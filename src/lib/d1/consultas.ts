// Las funciones de la base que solo leen (informes, catálogo, panel general), con los mismos nombres, argumentos y
// permisos que en supabase/*.sql. tests/d1/consultas.mjs compara sus resultados con los de Postgres.
import {
  actorParams, courseInTenant, courseVisible, editsCourse, enrolled, superAdmin, tenantAdmin, UID, type Actor,
} from "./permisos.ts";
import { SERVER, type Row, type SqlValue, type Statement } from "./escritura.ts";

/** Ejecuta varias consultas en una sola transacción y devuelve las filas de cada una. */
export type Database = { batch(statements: Statement[]): Promise<Row[][]> };

type Argument = "text" | "integer" | "time";
type Read = {
  /** Quién puede llamarla: cualquiera, quien inició sesión o solo el servidor. */
  access: "anyone" | "signed-in" | "server";
  /** En orden: el primero es ?3. Los que tienen valor por defecto se pueden omitir. */
  args?: Readonly<Record<string, Argument | { type: Argument; default: SqlValue }>>;
  /** Si no se cumple, falla con "Sin permiso" en lugar de no devolver nada. */
  requires?: string;
  sql: string;
  /** Devuelve un solo valor (la columna `value`) y no una tabla. */
  scalar?: true;
  booleans?: readonly string[];
  json?: readonly string[];
  /** Orden alfabético en español; SQLite pondría las tildes al final. */
  order?: readonly string[];
  limit?: number;
};

const ago = (days: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || ${days} || ' days')`;
const between = (value: string, low: number, high: number) => `min(max(${value}, ${low}), ${high})`;
/** Minúsculas también en las letras con tilde, que lower() de SQLite no cambia. */
const ACCENTS = [["Á", "á"], ["É", "é"], ["Í", "í"], ["Ó", "ó"], ["Ú", "ú"], ["Ü", "ü"], ["Ñ", "ñ"]] as const;
export const lowered = (text: string) => `lower(${ACCENTS.reduce((sql, [upper, lower]) => `replace(${sql}, '${upper}', '${lower}')`, text)})`;
const contains = (text: string, search: string) => `instr(${lowered(text)}, ${lowered(search)}) > 0`;

const countSince = (table: string, column: string, days: number, extra = "") =>
  `(SELECT count(*) FROM ${table} WHERE ${column} > ${ago(String(days))}${extra})`;
const countWhere = (table: string, condition = "1") => `(SELECT count(*) FROM ${table} WHERE ${condition})`;
const onDay = (column: string) => `${column} >= d.day || 'T00:00:00.000Z' AND ${column} < date(d.day, '+1 day') || 'T00:00:00.000Z'`;

// Avance de una persona (`user`) en un curso (`course`).
const lessonsDone = (course: string, user: string) =>
  `(SELECT count(*) FROM progress pr JOIN lessons l ON l.id = pr.lesson_id WHERE pr.user_id = ${user} AND l.course_id = ${course})`;
const lessonsTotal = (course: string) => `(SELECT count(*) FROM lessons l WHERE l.course_id = ${course})`;
const attempts = (value: string, course: string, user: string) =>
  `(SELECT ${value} FROM exam_attempts a JOIN exams x ON x.id = a.exam_id WHERE x.course_id = ${course} AND a.user_id = ${user})`;
const certificateCode = (course: string, user: string) =>
  `(SELECT ce.code FROM certificates ce WHERE ce.course_id = ${course} AND ce.user_id = ${user} AND ce.revoked = 0 ORDER BY ce.issued_at DESC LIMIT 1)`;

const traffic = (fields: string, rest: string) => `json((SELECT json_group_array(json_object(${fields})) FROM (${rest})))`;
const recentViews = `created_at > ${ago(between("?3", 1, 365))}`;
const viewsOfTenant = `${recentViews} AND (?4 IS NULL OR tenant_id = ?4)`;

export const READS = {
  // --- Catálogo y curso --------------------------------------------------------------------------------
  tenant_course_ids: {
    access: "anyone", args: { p_tenant: "text" }, booleans: ["licensed"],
    sql: `SELECT id AS course_id, 0 AS licensed FROM courses WHERE tenant_id = ?3
      UNION ALL SELECT course_id, 1 FROM course_licenses WHERE tenant_id = ?3`,
  },
  course_stats: {
    access: "anyone", args: { p_tenant: "text" },
    sql: `SELECT c.id AS course_id,
        (SELECT round(avg(r.rating), 1) FROM reviews r WHERE r.course_id = c.id) AS rating_avg,
        (SELECT count(*) FROM reviews r WHERE r.course_id = c.id) AS rating_count,
        (SELECT count(*) FROM enrollments e WHERE e.course_id = c.id) AS students
      FROM courses c
      WHERE c.published = 1 AND (c.tenant_id = ?3 OR c.id IN (SELECT course_id FROM course_licenses WHERE tenant_id = ?3))`,
  },
  course_syllabus: {
    access: "anyone", args: { p_course: "text" }, booleans: ["is_preview"],
    sql: `SELECT id, title, position, section_id, kind, duration_minutes, is_preview FROM lessons
      WHERE course_id = ?3 AND (${courseVisible("?3")} OR ${editsCourse("?3")})`,
  },
  is_enrolled: { access: "anyone", args: { p_course: "text" }, scalar: true, booleans: ["value"], sql: `SELECT ${enrolled("?3")} AS value` },
  can_edit_course: {
    access: "anyone", args: { p_course: "text" }, scalar: true, booleans: ["value"], sql: `SELECT coalesce(${editsCourse("?3")}, 0) AS value`,
  },
  my_calendar: {
    access: "signed-in", args: { p_from: "time", p_to: "time" }, booleans: ["submitted"],
    sql: `SELECT l.id AS lesson_id, c.id AS course_id, c.slug AS course_slug, c.title AS course_title, l.title AS lesson_title, l.kind,
        coalesce(l.live_at, l.due_at) AS at,
        EXISTS (SELECT 1 FROM assignment_submissions s WHERE s.lesson_id = l.id AND s.user_id = ${UID}) AS submitted
      FROM enrollments e
      JOIN courses c ON c.id = e.course_id AND c.published = 1
      JOIN lessons l ON l.course_id = c.id
      WHERE e.user_id = ${UID}
        AND ((l.kind = 'en_vivo' AND l.live_at BETWEEN ?3 AND ?4) OR (l.kind = 'tarea' AND l.due_at BETWEEN ?3 AND ?4))
      ORDER BY at`,
  },
  exam_attempt_questions: {
    access: "signed-in", args: { p_attempt: "text" }, json: ["options"],
    sql: `SELECT q.id, q.position, q.prompt, q.options
      FROM exam_attempts a
      JOIN exams e ON e.id = a.exam_id
      JOIN exam_questions q ON q.exam_id = a.exam_id
      WHERE a.id = ?3 AND a.user_id = ${UID} AND a.submitted_at IS NULL AND e.published = 1 AND ${enrolled("e.course_id")}
        AND (a.question_ids IS NULL OR q.id IN (SELECT value FROM json_each(a.question_ids)))
      ORDER BY coalesce((SELECT key FROM json_each(a.question_ids) WHERE value = q.id), q.position), q.created_at`,
  },

  // --- Certificados e instructores ---------------------------------------------------------------------
  verify_certificate: {
    access: "anyone", args: { p_code: "text", p_tenant: "text" }, booleans: ["revoked"],
    sql: `SELECT code, first_name, last_name, course_title, modality, hours, issued_at, expires_at, revoked
      FROM certificates WHERE code = upper(trim(?3)) AND tenant_id = ?4`,
  },
  certificate_issuer: {
    access: "anyone", args: { p_code: "text", p_tenant: "text" },
    sql: `SELECT t.legal_name, t.id_type, t.id_number FROM tenants t
      WHERE t.id = ?4 AND EXISTS (SELECT 1 FROM certificates c WHERE c.tenant_id = t.id AND c.code = ?3)`,
  },
  pending_certificates: {
    access: "signed-in", args: { p_tenant: "text" }, requires: tenantAdmin("?3"), order: ["course_title", "last_name", "first_name"], limit: 500,
    sql: `WITH totals AS (
        SELECT l.course_id, count(*) AS n FROM lessons l JOIN courses c ON c.id = l.course_id WHERE c.tenant_id = ?3 GROUP BY l.course_id
      ), done AS (
        SELECT p.user_id, l.course_id, count(*) AS n FROM progress p JOIN lessons l ON l.id = p.lesson_id
        WHERE l.course_id IN (SELECT course_id FROM totals) GROUP BY p.user_id, l.course_id
      )
      SELECT d.user_id, coalesce(pr.first_name, '') AS first_name, coalesce(pr.last_name, '') AS last_name, d.course_id, c.title AS course_title
      FROM done d
      JOIN totals t ON t.course_id = d.course_id AND d.n >= t.n
      JOIN courses c ON c.id = d.course_id AND c.published = 1
      LEFT JOIN profiles pr ON pr.id = d.user_id
      WHERE EXISTS (
          SELECT 1 FROM enrollments en
          JOIN memberships m ON m.user_id = en.user_id AND m.tenant_id = en.tenant_id
          JOIN tenants et ON et.id = en.tenant_id AND et.active = 1
          JOIN tenants ot ON ot.id = c.tenant_id AND ot.active = 1
          WHERE en.user_id = d.user_id AND en.course_id = d.course_id AND ${courseInTenant("en.course_id", "en.tenant_id")})
        AND NOT EXISTS (SELECT 1 FROM certificates ce WHERE ce.user_id = d.user_id AND ce.course_id = d.course_id)`,
  },
  public_academic_records: {
    access: "anyone", args: { p_user: "text" },
    sql: `SELECT kind, level, title, institution, country, year, expires_on, verify_url, start_date, end_date FROM academic_records
      WHERE user_id = ?3 AND verified = 1 AND (expires_on IS NULL OR expires_on >= date('now'))
        AND EXISTS (SELECT 1 FROM instructors i WHERE i.user_id = ?3 AND i.status = 'approved')
      ORDER BY CASE kind WHEN 'degree' THEN 1 WHEN 'certification' THEN 2 ELSE 3 END,
        coalesce(year, CAST(substr(end_date, 1, 4) AS INTEGER), CAST(substr(start_date, 1, 4) AS INTEGER)) DESC NULLS LAST`,
  },
  instructor_balances: {
    access: "signed-in", args: { p_tenant: "text" },
    sql: `SELECT i.user_id AS instructor_id, i.display_name, i.payout_email,
        coalesce((SELECT sum(p.instructor_cents) FROM payments p WHERE p.tenant_id = ?3 AND p.instructor_id = i.user_id AND p.status = 'completed'), 0) AS earned_cents,
        coalesce((SELECT sum(o.amount_cents) FROM payouts o WHERE o.tenant_id = ?3 AND o.instructor_id = i.user_id), 0) AS paid_cents,
        (SELECT count(*) FROM payments p WHERE p.tenant_id = ?3 AND p.instructor_id = i.user_id AND p.status = 'completed') AS sales
      FROM instructors i WHERE i.tenant_id = ?3 AND (i.user_id = ${UID} OR ${tenantAdmin("?3")})`,
  },

  // --- Empresa -----------------------------------------------------------------------------------------
  tenant_members: {
    access: "signed-in", args: { p_tenant: "text" },
    sql: `SELECT m.user_id, u.email, p.first_name, p.last_name, m.role, m.created_at
      FROM memberships m JOIN users u ON u.id = m.user_id LEFT JOIN profiles p ON p.id = m.user_id
      WHERE m.tenant_id = ?3 AND ${tenantAdmin("?3")}
      ORDER BY m.role, m.created_at DESC`,
  },
  tenant_private: {
    access: "signed-in", args: { p_tenant: { type: "text", default: null } },
    sql: `SELECT id AS tenant_id, instructor_share, legal_name, id_type, id_number FROM tenants t
      WHERE (?3 IS NULL OR id = ?3) AND ${tenantAdmin("t.id")}`,
  },
  license_usage: {
    access: "signed-in", args: { p_tenant: "text" }, requires: tenantAdmin("?3"),
    sql: "SELECT course_id, count(*) AS used FROM enrollments WHERE tenant_id = ?3 GROUP BY course_id",
  },
  my_invitations: {
    access: "signed-in",
    sql: `SELECT t.id AS tenant_id, t.slug AS tenant_slug, t.name AS tenant_name, i.created_at AS invited_at
      FROM invitations i
      JOIN tenants t ON t.id = i.tenant_id AND t.active = 1
      JOIN users u ON u.id = ${UID}
      WHERE i.claimed_at IS NULL AND i.email = lower(u.email)
        AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ${UID} AND m.tenant_id = t.id)
      ORDER BY i.created_at DESC`,
  },
  tenant_report: {
    access: "signed-in", args: { p_tenant: "text" }, booleans: ["exam_passed"], order: ["last_name", "first_name", "course_title"],
    sql: `SELECT e.user_id, u.email, p.first_name, p.last_name,
        (SELECT group_concat(name, ', ') FROM (
          SELECT g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = e.user_id AND g.tenant_id = ?3 ORDER BY g.name)) AS groups,
        c.id AS course_id, c.title AS course_title, e.created_at AS enrolled_at,
        ${lessonsDone("c.id", "e.user_id")} AS lessons_done, ${lessonsTotal("c.id")} AS lessons_total,
        coalesce(${attempts("max(a.passed)", "c.id", "e.user_id")}, 0) AS exam_passed, ${attempts("max(a.score)", "c.id", "e.user_id")} AS best_score,
        ${certificateCode("c.id", "e.user_id")} AS certificate_code,
        max(e.created_at, coalesce((SELECT max(pr.completed_at) FROM progress pr JOIN lessons l ON l.id = pr.lesson_id
          WHERE pr.user_id = e.user_id AND l.course_id = c.id), '')) AS last_activity
      FROM enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN users u ON u.id = e.user_id
      LEFT JOIN profiles p ON p.id = e.user_id
      WHERE ${tenantAdmin("?3")} AND (e.tenant_id = ?3 OR (e.tenant_id IS NULL AND c.tenant_id = ?3))`,
  },
  course_gradebook: {
    access: "signed-in", args: { p_course: "text" }, booleans: ["exam_passed"], json: ["assignments"], order: ["last_name", "first_name", "email"],
    sql: `SELECT e.user_id, u.email, p.first_name, p.last_name, t.name AS tenant_name, e.created_at AS enrolled_at,
        ${lessonsDone("?3", "e.user_id")} AS lessons_done, ${lessonsTotal("?3")} AS lessons_total,
        ${attempts("max(a.score)", "?3", "e.user_id")} AS exam_score, coalesce(${attempts("max(a.passed)", "?3", "e.user_id")}, 0) AS exam_passed,
        (SELECT json_group_object(s.lesson_id, s.grade) FROM assignment_submissions s WHERE s.course_id = ?3 AND s.user_id = e.user_id) AS assignments,
        ${certificateCode("?3", "e.user_id")} AS certificate_code
      FROM enrollments e
      JOIN users u ON u.id = e.user_id
      LEFT JOIN profiles p ON p.id = e.user_id
      LEFT JOIN tenants t ON t.id = e.tenant_id
      WHERE e.course_id = ?3 AND ${editsCourse("?3")}`,
  },

  // --- Panel general -----------------------------------------------------------------------------------
  admin_overview: {
    access: "signed-in", requires: superAdmin, scalar: true, json: ["value"],
    sql: `SELECT json_object(
      'users', ${countWhere("users")}, 'users_7d', ${countSince("users", "created_at", 7)}, 'users_30d', ${countSince("users", "created_at", 30)},
      'active_7d', (SELECT count(DISTINCT user_id) FROM progress WHERE completed_at > ${ago("7")}),
      'tenants', ${countWhere("tenants")}, 'tenants_active', ${countWhere("tenants", "active = 1")},
      'courses_published', ${countWhere("courses", "published = 1")},
      'courses_draft', ${countWhere("courses", "published = 0 AND review_status <> 'review'")},
      'courses_review', ${countWhere("courses", "review_status = 'review'")},
      'instructors_approved', ${countWhere("instructors", "status = 'approved'")},
      'instructors_pending', ${countWhere("instructors", "status = 'pending'")},
      'enrollments', ${countWhere("enrollments")}, 'enrollments_30d', ${countSince("enrollments", "created_at", 30)},
      'lessons_done_7d', ${countSince("progress", "completed_at", 7)},
      'certificates', ${countWhere("certificates", "revoked = 0")},
      'certificates_30d', ${countSince("certificates", "created_at", 30, " AND revoked = 0")},
      'exam_attempts_30d', ${countSince("exam_attempts", "submitted_at", 30)},
      'exam_passed_30d', ${countSince("exam_attempts", "submitted_at", 30, " AND passed = 1")},
      'views_today', ${countWhere("page_views", "created_at > date('now') || 'T00:00:00.000Z'")},
      'views_7d', ${countSince("page_views", "created_at", 7)},
      'visitors_7d', (SELECT count(DISTINCT visitor) FROM page_views WHERE created_at > ${ago("7")}),
      'errors_24h', ${countSince("app_errors", "created_at", 1)}, 'errors_open', ${countWhere("app_errors", "resolved = 0")}) AS value`,
  },
  admin_daily: {
    access: "signed-in", args: { p_days: { type: "integer", default: 30 } }, requires: superAdmin,
    sql: `WITH RECURSIVE d(day) AS (
        SELECT date('now', '-' || (${between("?3", 1, 365)} - 1) || ' days') UNION ALL SELECT date(day, '+1 day') FROM d WHERE day < date('now')
      )
      SELECT d.day,
        (SELECT count(*) FROM page_views WHERE ${onDay("created_at")}) AS views,
        (SELECT count(DISTINCT visitor) FROM page_views WHERE ${onDay("created_at")}) AS visitors,
        (SELECT count(*) FROM users WHERE ${onDay("created_at")}) AS signups,
        (SELECT count(*) FROM enrollments WHERE ${onDay("created_at")}) AS enrollments,
        (SELECT count(*) FROM progress WHERE ${onDay("completed_at")}) AS lessons_done,
        (SELECT count(*) FROM app_errors WHERE ${onDay("created_at")}) AS errors
      FROM d ORDER BY d.day`,
  },
  admin_traffic: {
    access: "signed-in", args: { p_days: { type: "integer", default: 7 }, p_tenant: { type: "text", default: null } }, requires: superAdmin,
    scalar: true, json: ["value"],
    sql: `SELECT json_object(
      'pages', ${traffic("'path', path, 'views', views, 'visitors', visitors", `SELECT path, count(*) AS views, count(DISTINCT visitor) AS visitors
        FROM page_views WHERE ${viewsOfTenant} GROUP BY path ORDER BY views DESC, path LIMIT 25`)},
      'referrers', ${traffic("'referrer', source, 'views', views", `SELECT coalesce(referrer, 'Directo') AS source, count(*) AS views
        FROM page_views WHERE ${viewsOfTenant} GROUP BY source ORDER BY views DESC, source LIMIT 15`)},
      'devices', ${traffic("'device', device, 'views', views", `SELECT device, count(*) AS views
        FROM page_views WHERE ${viewsOfTenant} GROUP BY device ORDER BY views DESC, device`)},
      'tenants', ${traffic("'name', tenant, 'views', views, 'visitors', visitors", `SELECT coalesce(t.name, 'Sin empresa') AS tenant, count(*) AS views,
        count(DISTINCT v.visitor) AS visitors FROM page_views v LEFT JOIN tenants t ON t.id = v.tenant_id WHERE v.${recentViews}
        GROUP BY tenant ORDER BY views DESC, tenant`)},
      'courses', ${traffic("'title', title, 'tenant', tenant, 'enrollments', enrollments, 'recent', recent", `SELECT c.title, t.name AS tenant,
        count(e.user_id) AS enrollments, count(e.user_id) FILTER (WHERE e.${recentViews}) AS recent
        FROM courses c JOIN tenants t ON t.id = c.tenant_id LEFT JOIN enrollments e ON e.course_id = c.id
        WHERE c.published = 1 GROUP BY c.id ORDER BY enrollments DESC, c.title LIMIT 10`)}) AS value`,
  },
  my_email_verified: {
    access: "signed-in", scalar: true, booleans: ["value"],
    sql: `SELECT EXISTS (SELECT 1 FROM users u WHERE u.id = ${UID} AND u.email_verified = 1) AS value`,
  },
  admin_users: {
    access: "signed-in", args: { p_search: { type: "text", default: "" }, p_limit: { type: "integer", default: 200 } }, requires: superAdmin,
    booleans: ["is_super_admin"],
    sql: `SELECT u.id AS user_id, u.email, p.first_name, p.last_name, u.created_at,
        u.last_sign_in_at, coalesce(p.is_super_admin, 0) AS is_super_admin,
        (SELECT group_concat(label, ', ') FROM (SELECT t.name || CASE WHEN m.role = 'admin' THEN ' (admin)' ELSE '' END AS label
          FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = u.id ORDER BY t.name)) AS tenants,
        (SELECT count(*) FROM enrollments e WHERE e.user_id = u.id) AS enrollments,
        (SELECT count(*) FROM certificates c WHERE c.user_id = u.id AND c.revoked = 0) AS certificates
      FROM users u LEFT JOIN profiles p ON p.id = u.id
      WHERE coalesce(?3, '') = '' OR ${contains("u.email", "?3")}
        OR ${contains("(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''))", "?3")}
      ORDER BY u.created_at DESC LIMIT ${between("?4", 1, 1000)}`,
  },
  instructor_quality: {
    access: "signed-in", booleans: ["flagged"],
    sql: `WITH r AS (
        SELECT c.instructor_id, c.tenant_id, count(*) AS n, round(avg(rv.rating), 2) AS average
        FROM reviews rv JOIN courses c ON c.id = rv.course_id WHERE c.instructor_id IS NOT NULL GROUP BY c.instructor_id, c.tenant_id
      ), p AS (
        SELECT instructor_id, tenant_id, count(*) FILTER (WHERE status IN ('completed', 'refunded')) AS sales,
          count(*) FILTER (WHERE status = 'refunded') AS refunds
        FROM payments WHERE instructor_id IS NOT NULL GROUP BY instructor_id, tenant_id
      ), q AS (
        SELECT i.user_id, i.tenant_id, t.name AS tenant_name, i.display_name, i.slug, coalesce(r.n, 0) AS reviews, r.average AS rating_avg,
          coalesce(p.sales, 0) AS sales, coalesce(p.refunds, 0) AS refunds,
          CASE WHEN p.sales > 0 THEN round(1.0 * p.refunds / p.sales, 3) END AS refund_rate
        FROM instructors i
        JOIN tenants t ON t.id = i.tenant_id
        LEFT JOIN r ON r.instructor_id = i.user_id AND r.tenant_id = i.tenant_id
        LEFT JOIN p ON p.instructor_id = i.user_id AND p.tenant_id = i.tenant_id
        WHERE i.status = 'approved' AND ${superAdmin}
      )
      SELECT q.*, coalesce((reviews >= 10 AND rating_avg < 3) OR (sales >= 10 AND refund_rate > 0.10), 0) AS flagged
      FROM q ORDER BY flagged DESC, rating_avg ASC NULLS LAST, display_name`,
  },
  setting_bool: {
    access: "signed-in", args: { p_key: "text" }, scalar: true, booleans: ["value"],
    sql: "SELECT coalesce((SELECT value = 'true' FROM platform_settings WHERE key = ?3), 0) AS value",
  },

  // --- Tareas del servidor -----------------------------------------------------------------------------
  expired_documents: {
    access: "server", args: { p_open_days: "integer", p_approved_days: "integer", p_limit: { type: "integer", default: 200 } },
    sql: `SELECT 'application-files' AS bucket, f.path FROM application_files f JOIN applications a ON a.id = f.application_id
      WHERE (a.status IN ('draft', 'needs_changes', 'rejected')
          AND max(a.updated_at, coalesce(a.reviewed_at, ''), f.created_at) < ${ago("max(?3, 30)")})
        OR (a.status IN ('approved', 'suspended')
          AND max(coalesce(a.approved_at, ''), coalesce(a.last_revalidated_at, ''), coalesce(a.reviewed_at, ''), f.created_at) < ${ago("max(?4, 30)")})
      UNION ALL
      SELECT o.bucket, o.path FROM stored_files o
      WHERE o.created_at < ${ago("7")} AND (
        (o.bucket = 'application-files' AND NOT EXISTS (SELECT 1 FROM application_files f WHERE f.path = o.path))
        OR (o.bucket = 'academic-files' AND NOT EXISTS (SELECT 1 FROM academic_records r WHERE r.document_path = o.path)))
      LIMIT ${between("?5", 1, 1000)}`,
  },
} as const satisfies Readonly<Record<string, Read>>;

export type ReadName = keyof typeof READS;

/** Error con el mismo código que da Postgres. */
export class DatabaseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Valores ?3, ?4... a partir de los argumentos con nombre. */
export function argumentValues(declared: Read["args"], given: Row): SqlValue[] {
  for (const name of Object.keys(given)) if (!Object.hasOwn(declared ?? {}, name)) throw new DatabaseError("PGRST202", `Argumento desconocido: ${name}`);
  return Object.entries(declared ?? {}).map(([name, spec]) => {
    const { type, default: fallback } = typeof spec === "string" ? { type: spec, default: undefined } : spec;
    const value = given[name] === undefined ? fallback : given[name];
    if (value === undefined) throw new DatabaseError("PGRST202", `Falta el argumento ${name}`);
    if (value === null) return null;
    if (type === "integer" && Number.isInteger(value)) return value as number;
    if (type === "text" && typeof value === "string") return value;
    if (type === "time" && (typeof value === "string" || value instanceof Date)) {
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    throw new DatabaseError("22P02", `Valor no válido para ${name}`);
  });
}

const collator = new Intl.Collator("es");
function compareBy(columns: readonly string[]) {
  return (a: Row, b: Row): number => {
    for (const column of columns) {
      const [x, y] = [a[column], b[column]];
      // Los que no tienen nombre van al final.
      if (x === null || y === null) {
        if (x !== y) return x === null ? 1 : -1;
        continue;
      }
      const order = collator.compare(String(x), String(y));
      if (order) return order;
    }
    return 0;
  };
}

/** Llama a una de las funciones de `READS` en nombre de una persona o del servidor. */
export async function callRead(db: Database, name: ReadName, given: Row, caller: Actor | typeof SERVER): Promise<unknown> {
  const read: Read = READS[name];
  const actor: Actor = caller === SERVER ? { userId: null, mfa: false } : caller;
  if (caller !== SERVER && (read.access === "server" || (read.access === "signed-in" && !caller.userId))) {
    throw new DatabaseError("42501", "Sin permiso");
  }
  const params = [...actorParams(actor), ...argumentValues(read.args, given)];
  const statement = (sql: string): Statement => {
    const used = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
    return { sql, params: params.slice(0, used) };
  };
  const results = await db.batch([...(read.requires ? [statement(`SELECT coalesce(${read.requires}, 0) AS allowed`)] : []), statement(read.sql)]);
  if (read.requires && !results[0][0].allowed) throw new DatabaseError("P0001", "Sin permiso");
  const rows = results.at(-1)!.map((row) => {
    const decoded = { ...row };
    for (const column of read.booleans ?? []) decoded[column] = decoded[column] === 1;
    for (const column of read.json ?? []) decoded[column] = JSON.parse(decoded[column] as string);
    return decoded;
  });
  if (read.scalar) return rows[0].value;
  if (read.order) rows.sort(compareBy(read.order));
  return read.limit ? rows.slice(0, read.limit) : rows;
}
