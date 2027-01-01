// Única forma de escribir en D1. Cada escritura es un lote (una transacción) que:
//   1. anota en `contexto` quién escribe, para los disparadores de d1/migrations;
//   2. comprueba los permisos de la fila tal como quedaría (`guardia`);
//   3. escribe, con los campos que la persona no decide ya corregidos (`FORCED`);
//   4. borra el contexto.
// Equivale a RLS y a los disparadores BEFORE de supabase/*.sql; lo comparan las pruebas de tests/d1.
import { COLUMN_KINDS } from "./columnas.ts";
import {
  UID, actorParams, courseTenant, editsCourse, lessonCourse, questionCourse, rowCheck, rowFilter, superAdmin, tenantAdmin,
  type Actor,
} from "./permisos.ts";

/** El propio servidor: pagos, tareas diarias. No aplica permisos ni campos protegidos. */
export const SERVER = Symbol("servidor");
/**
 * Una función del servidor que ya comprobó el permiso y escribe en nombre de la persona (las `security definer` de
 * Postgres). No se vuelven a mirar los permisos de la fila, pero sí los campos protegidos y las demás reglas.
 */
export type Trusted = Actor & { trusted: true };
export type Writer = Actor | Trusted | typeof SERVER;

export type SqlValue = string | number | null;
export type Statement = { sql: string; params: SqlValue[] };
export type Row = Record<string, unknown>;
/** Añade un valor a la consulta y devuelve su marcador (?3, ?4...). */
export type Bind = (value: unknown, column?: string) => string;
/** Condición de las filas afectadas. `row` es el alias de la fila. */
export type Where = (row: string, bind: Bind) => string;

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const OLD = "fila";
const IN = "nueva";

// --- Valores -----------------------------------------------------------------------------------------

/** Convierte un valor de la app a como lo guarda D1. */
export function encode(table: string, column: string, value: unknown): SqlValue {
  if (value === null || value === undefined) return null;
  const kind = COLUMN_KINDS[table]?.[column];
  if (kind === "json") return JSON.stringify(value);
  if (kind === "time") {
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new Error(`Fecha no válida en ${table}.${column}`);
    return date.toISOString();
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number" || typeof value === "string") return value;
  throw new Error(`Valor no admitido en ${table}.${column}`);
}

const identifier = (name: string): string => {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Nombre no válido: ${name}`);
  return `"${name}"`;
};

class Params {
  readonly values: SqlValue[];
  private readonly table: string;
  constructor(table: string, writer: Writer) {
    this.table = table;
    this.values = writer === SERVER ? [null, 0] : [...actorParams(writer)];
  }
  bind: Bind = (value, column = "") => `?${this.values.push(encode(this.table, column, value))}`;
  /** D1 rechaza los valores que la consulta no usa al final de la lista. */
  statement(sql: string): Statement {
    const used = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
    return { sql, params: this.values.slice(0, used) };
  }
}

// --- Campos que la persona no decide -----------------------------------------------------------------

/** Lo que se quiere guardar. `next` es la expresión del valor pedido y `old` la del guardado. */
type Change = {
  has: (column: string) => boolean;
  next: (column: string) => string;
  old: (column: string) => string;
  /** Escribe una persona, no el servidor. */
  person: boolean;
  submitting: boolean;
};
type Expressions = Record<string, string>;
type Forced = { insert?: (c: Change) => Expressions; update?: (c: Change) => Expressions };

const choose = (condition: string, yes: string, no: string) => `CASE WHEN ${condition} THEN ${yes} ELSE ${no} END`;
/** Conserva el valor guardado de estas columnas, salvo que se cumpla `unless`. */
const keep = (c: Change, columns: readonly string[], unless?: string): Expressions =>
  Object.fromEntries(columns.filter(c.has).map((col) => [col, unless ? choose(unless, c.next(col), c.old(col)) : c.old(col)]));
/** Alguna de estas columnas quedaría distinta. */
const changes = (c: Change, columns: readonly string[]) =>
  columns.filter(c.has).map((col) => `${c.old(col)} IS NOT ${c.next(col)}`).join(" OR ") || "0";
/** Nombre y primera letra del apellido. */
const displayName = (user: string) =>
  `coalesce((SELECT trim(first_name || ' ' || coalesce(nullif(substr(last_name, 1, 1), '') || '.', '')) FROM profiles WHERE id = ${user}), '')`;

const ACADEMIC_CONTENT = [
  "kind", "level", "title", "institution", "country", "year", "expires_on", "verify_url", "start_date", "end_date", "document_path",
] as const;
/** Cambiar cualquiera de estos datos de un curso aprobado obliga a revisarlo de nuevo. */
const COURSE_CONTENT = [
  "slug", "title", "summary", "description", "image_url", "category_id", "level", "language", "what_you_learn", "requirements", "promo_video_url",
  "price_cents", "currency", "created_at", "id",
] as const;

const FORCED: Readonly<Record<string, Forced>> = {
  academic_records: {
    insert: (c): Expressions => {
      const verified = c.has("verified") ? `${c.next("verified")} = 1` : "0";
      if (!c.person) return { updated_at: NOW, verified_at: choose(verified, NOW, "NULL"), verified_by: "NULL" };
      return {
        updated_at: NOW,
        user_id: choose(superAdmin, c.next("user_id"), UID),
        verified: choose(`${superAdmin} AND ${verified}`, "1", "0"),
        verified_at: choose(`${superAdmin} AND ${verified}`, NOW, "NULL"),
        verified_by: choose(`${superAdmin} AND ${verified}`, UID, "NULL"),
      };
    },
    update: (c) => {
      const verifier = (stamp: string, col: string) =>
        choose(`${c.next("verified")} IS NOT ${c.old("verified")}`, choose(`${c.next("verified")} = 1`, stamp, "NULL"), c.next(col));
      if (!c.person) return { updated_at: NOW, verified_at: verifier(NOW, "verified_at"), verified_by: verifier("NULL", "verified_by") };
      const changed = changes(c, ACADEMIC_CONTENT);
      return {
        ...keep(c, ["user_id", "created_at"], superAdmin),
        updated_at: NOW,
        verified: choose(superAdmin, c.next("verified"), choose(changed, "0", c.old("verified"))),
        verified_at: choose(superAdmin, verifier(NOW, "verified_at"), choose(changed, "NULL", c.old("verified_at"))),
        verified_by: choose(superAdmin, verifier(UID, "verified_by"), choose(changed, "NULL", c.old("verified_by"))),
      };
    },
  },
  applications: {
    insert: (c) => {
      const approved = c.has("status") ? `${c.next("status")} = 'approved'` : "0";
      const dates = {
        updated_at: NOW,
        approved_at: choose(approved, `coalesce(${c.next("approved_at")}, ${NOW})`, c.next("approved_at")),
        revalidate_by: choose(
          `${approved} AND coalesce(${c.next("revalidate_by")} < date('now'), 1)`, "date('now', '+365 days')", c.next("revalidate_by"),
        ),
      };
      if (!c.person) return dates;
      const reset = { status: "'draft'", check_identity: "0", check_documents: "0", check_academic: "0", decision_note: "''" };
      const empty = ["submitted_at", "reviewed_at", "reviewed_by", "email_verified_at", "last_revalidated_at"];
      return {
        updated_at: NOW,
        user_id: choose(superAdmin, c.next("user_id"), UID),
        ...Object.fromEntries(Object.entries(reset).filter(([col]) => c.has(col)).map(([col, v]) => [col, choose(superAdmin, c.next(col), v)])),
        ...Object.fromEntries(empty.filter(c.has).map((col) => [col, choose(superAdmin, c.next(col), "NULL")])),
        ...(c.has("tenant_id") ? { tenant_id: choose(`${superAdmin} OR ${c.next("kind")} <> 'company'`, c.next("tenant_id"), "NULL") } : {}),
        approved_at: choose(superAdmin, dates.approved_at, "NULL"),
        revalidate_by: choose(superAdmin, dates.revalidate_by, "NULL"),
      };
    },
    update: (c) => {
      const approving = c.has("status") ? `${c.next("status")} = 'approved' AND ${c.old("status")} <> 'approved'` : "0";
      const dates = {
        approved_at: choose(approving, `coalesce(${c.next("approved_at")}, ${NOW})`, c.next("approved_at")),
        revalidate_by: choose(
          `${approving} AND coalesce(${c.next("revalidate_by")} < date('now'), 1)`, "date('now', '+365 days')", c.next("revalidate_by"),
        ),
      };
      if (!c.person) return { updated_at: NOW, ...dates };
      const decided = [
        "user_id", "kind", "status", "tenant_id", "submitted_at", "created_at", "check_identity", "check_documents", "check_academic",
        "decision_note", "reviewed_at", "reviewed_by",
      ];
      return {
        updated_at: NOW,
        ...(c.submitting ? {} : keep(c, decided, superAdmin)),
        ...keep(c, ["last_revalidated_at"], superAdmin),
        approved_at: choose(superAdmin, dates.approved_at, c.old("approved_at")),
        revalidate_by: choose(superAdmin, dates.revalidate_by, c.old("revalidate_by")),
        // Otro correo de contacto hay que confirmarlo de nuevo.
        email_verified_at: choose(
          superAdmin, c.next("email_verified_at"),
          choose(`lower(${c.next("contact_email")}) = lower(${c.old("contact_email")})`, c.old("email_verified_at"), "NULL"),
        ),
      };
    },
  },
  assignment_submissions: {
    insert: (c) => ({
      course_id: lessonCourse(c.next("lesson_id")), submitted_at: NOW, grade: "NULL", feedback: "''", graded_at: "NULL", graded_by: "NULL",
    }),
    update: (c) => {
      // Quien edita el curso califica y no toca lo entregado; el alumno, al revés.
      const course = lessonCourse(c.next("lesson_id"));
      const grader = editsCourse(course);
      const graded = `${c.next("grade")} IS NOT NULL`;
      return {
        course_id: `coalesce(${course}, ${c.old("course_id")})`,
        ...Object.fromEntries(["body", "file_path", "file_name"].filter(c.has).map((col) => [col, choose(grader, c.old(col), c.next(col))])),
        submitted_at: choose(grader, c.old("submitted_at"), NOW),
        grade: choose(grader, c.next("grade"), "NULL"),
        feedback: choose(grader, c.next("feedback"), "''"),
        graded_at: choose(`${grader} AND ${graded}`, NOW, "NULL"),
        graded_by: choose(`${grader} AND ${graded}`, UID, "NULL"),
      };
    },
  },
  coupons: {
    insert: (c) => ({ ...(c.person ? { uses: "0" } : {}), ...(c.has("created_by") ? {} : { created_by: UID }) }),
    update: (c) => (c.person ? keep(c, ["uses", "tenant_id"]) : {}),
  },
  courses: {
    insert: (c): Expressions => {
      if (!c.person) return {};
      const admin = tenantAdmin(c.next("tenant_id"));
      return {
        instructor_id: choose(admin, c.next("instructor_id"), UID),
        published: choose(admin, c.has("published") ? c.next("published") : "0", "0"),
        review_status: choose(admin, c.has("review_status") ? c.next("review_status") : "'approved'", "'draft'"),
        review_note: choose(admin, c.has("review_note") ? c.next("review_note") : "''", "''"),
      };
    },
    update: (c) => {
      // Publicar a mano un curso pendiente equivale a aprobarlo.
      const publishing = `${c.next("published")} = 1 AND ${c.old("published")} = 0 AND ${c.next("review_status")} IN ('review', 'returned')
        AND ${c.next("review_status")} = ${c.old("review_status")}`;
      const byAdmin = {
        review_status: choose(publishing, "'approved'", c.next("review_status")),
        review_note: choose(publishing, "''", c.next("review_note")),
      };
      if (!c.person) return byAdmin;
      const admin = tenantAdmin(c.next("tenant_id"));
      return {
        ...keep(c, ["instructor_id", "tenant_id", "published"], admin),
        review_note: choose(admin, byAdmin.review_note, c.old("review_note")),
        review_status: `CASE WHEN ${admin} THEN ${byAdmin.review_status}
          WHEN ${c.old("review_status")} = 'approved' AND ${c.next("review_status")} = 'approved' AND (${changes(c, COURSE_CONTENT)}) THEN 'review'
          ELSE ${c.next("review_status")} END`,
      };
    },
  },
  enrollments: {
    // Por defecto, la empresa del curso; si el alumno no es miembro de ella, la primera empresa suya que lo ofrece.
    insert: (c) => ({
      tenant_id: `coalesce(${c.next("tenant_id")},
        (SELECT c.tenant_id FROM courses c JOIN memberships m ON m.tenant_id = c.tenant_id AND m.user_id = ${c.next("user_id")} WHERE c.id = ${c.next("course_id")}),
        (SELECT l.tenant_id FROM course_licenses l JOIN memberships m ON m.tenant_id = l.tenant_id AND m.user_id = ${c.next("user_id")}
          WHERE l.course_id = ${c.next("course_id")} ORDER BY l.created_at LIMIT 1),
        ${courseTenant(c.next("course_id"))})`,
    }),
  },
  instructors: {
    insert: (c): Expressions => {
      if (!c.person) return {};
      const admin = tenantAdmin(c.next("tenant_id"));
      return {
        user_id: choose(admin, c.next("user_id"), UID),
        status: choose(admin, c.has("status") ? c.next("status") : "'pending'", "'pending'"),
        review_note: choose(admin, c.has("review_note") ? c.next("review_note") : "''", "''"),
        reviewed_at: choose(admin, c.next("reviewed_at"), "NULL"),
      };
    },
    update: (c) => {
      const reviewed = choose(`${c.next("status")} <> ${c.old("status")}`, NOW, c.next("reviewed_at"));
      if (!c.person) return { reviewed_at: reviewed };
      const admin = tenantAdmin(c.next("tenant_id"));
      return {
        ...keep(c, ["user_id", "tenant_id", "review_note"], admin),
        reviewed_at: choose(admin, reviewed, c.old("reviewed_at")),
        // Un instructor rechazado que corrige su perfil vuelve a quedar pendiente.
        status: choose(admin, c.next("status"), choose(`${c.old("status")} = 'rejected'`, "'pending'", c.old("status"))),
      };
    },
  },
  lesson_answers: {
    insert: (c) => {
      const user = c.has("user_id") ? c.next("user_id") : UID;
      return {
        user_id: user, author_name: displayName(user), is_instructor: `coalesce(${editsCourse(questionCourse(c.next("question_id")))}, 0)`,
      };
    },
    update: (c) => keep(c, ["question_id", "user_id", "author_name", "is_instructor", "created_at"]),
  },
  lesson_questions: {
    insert: (c) => {
      const user = c.has("user_id") ? c.next("user_id") : UID;
      return { user_id: user, course_id: lessonCourse(c.next("lesson_id")), author_name: displayName(user) };
    },
    update: (c) => keep(c, ["lesson_id", "course_id", "user_id", "author_name", "created_at"]),
  },
  payouts: { insert: (c): Expressions => (c.has("created_by") ? {} : { created_by: UID }) },
  reviews: {
    insert: (c) => ({ author_name: displayName(c.next("user_id")) }),
    update: (c) => ({ ...keep(c, ["user_id", "course_id", "created_at"]), author_name: displayName(c.next("user_id")), updated_at: NOW }),
  },
};

/** Correcciones que no dependen de la fila guardada. */
function normalize(table: string, row: Row): Row {
  if (table !== "applications") return row;
  const result = { ...row };
  if ("id_number" in row) result.id_number = String(row.id_number ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (typeof row.desired_slug === "string") result.desired_slug = row.desired_slug.trim().toLowerCase();
  return result;
}

// --- Construcción del lote ---------------------------------------------------------------------------

/** Lo que hay que ejecutar en un solo `batch`: si alguna parte falla no se guarda nada. */
export type Batch = {
  statements: Statement[];
  /** Posiciones de las escrituras pedidas, una por fila al insertar. */
  results: number[];
};
export type WriteOptions = {
  /** La persona está enviando esta solicitud de registro, ya comprobada por el servidor. */
  submittingApplication?: string;
  /** Columnas que devuelve la escritura, ya como SQL. */
  returning?: string;
};
export type Conflict = "ignore" | { columns: readonly string[] };

function wrap(writer: Writer, guards: Statement[], writes: Statement[], options: WriteOptions): Batch {
  const [user, mfa] = writer === SERVER ? [null, 0] : actorParams(writer);
  return {
    statements: [
      {
        sql: "UPDATE contexto SET user_id = ?1, mfa = ?2, enviando_solicitud = ?3 WHERE id = 1",
        params: [user, mfa, options.submittingApplication ?? null],
      },
      ...guards,
      ...writes,
      { sql: "UPDATE contexto SET user_id = NULL, mfa = 0, enviando_solicitud = NULL WHERE id = 1", params: [] },
    ],
    results: writes.map((_, i) => 1 + guards.length + i),
  };
}

/** Falla si alguna fila `v` de `source` no cumple la condición. */
const guard = (params: Params, source: string, condition: string): Statement =>
  params.statement(`INSERT INTO guardia (permiso) SELECT 0 WHERE EXISTS (SELECT 1 FROM (${source}) v WHERE NOT coalesce(${condition}, 0))`);

/** Columnas de la fila `v` que usa una condición. */
const ruleColumns = (condition: string) => [...new Set([...condition.matchAll(/\bv\.([a-z_]+)/g)].map((m) => m[1]))];
const project = (columns: readonly string[], expression: (column: string) => string) =>
  columns.map((col) => `${expression(col)} AS ${identifier(col)}`).join(", ") || "1";
const assignments = (expressions: Expressions) => Object.entries(expressions).map(([col, sql]) => `${identifier(col)} = ${sql}`).join(", ");
const returningClause = (options: WriteOptions) => (options.returning ? ` RETURNING ${options.returning}` : "");
const skipsRules = (writer: Writer): writer is Trusted | typeof SERVER => writer === SERVER || "trusted" in writer;
const isPerson = (writer: Writer) => writer !== SERVER && writer.userId !== null;
const old = (column: string) => `${OLD}.${identifier(column)}`;

export function insertBatch(table: string, rows: readonly Row[], writer: Writer, conflict?: Conflict, options: WriteOptions = {}): Batch {
  const target = identifier(table);
  const person = isPerson(writer);
  const guards: Statement[] = [];
  const writes: Statement[] = [];
  for (const raw of rows) {
    const row = normalize(table, raw);
    const columns = Object.keys(row).filter((col) => row[col] !== undefined);
    const params = new Params(table, writer);
    const source = `SELECT ${project(columns, (col) => params.bind(row[col], col))}`;
    const has = (col: string) => columns.includes(col);
    const next = (col: string) => (has(col) ? `${IN}.${identifier(col)}` : "NULL");
    const expressions: Expressions = {
      ...Object.fromEntries(columns.map((col) => [col, next(col)])),
      ...FORCED[table]?.insert?.({ has, next, old: () => "NULL", person, submitting: false }),
    };
    const names = Object.keys(expressions);
    const values = `SELECT ${project(names, (col) => expressions[col])} FROM (${source}) ${IN}`;

    if (!skipsRules(writer)) {
      // Lo que no se envía cuenta como NULL: ninguna regla de alta depende de un valor por defecto.
      const check = rowCheck(table, "insert", writer, "v");
      const missing = ruleColumns(check).filter((col) => !names.includes(col)).map((col) => `, NULL AS ${identifier(col)}`);
      guards.push(guard(params, `SELECT p.*${missing.join("")} FROM (${values}) p`, check));
    }

    let onConflict = conflict === "ignore" ? " ON CONFLICT DO NOTHING" : "";
    if (conflict && conflict !== "ignore") {
      // Al chocar con una fila que ya existe se aplican las reglas de cambiarla.
      const set: Expressions = {
        ...Object.fromEntries(columns.map((col) => [col, `excluded.${identifier(col)}`])),
        ...FORCED[table]?.update?.({
          has, old, person, submitting: false, next: (col) => (has(col) ? `excluded.${identifier(col)}` : old(col)),
        }),
      };
      onConflict = ` ON CONFLICT (${conflict.columns.map(identifier).join(", ")}) DO UPDATE SET ${assignments(set)}`;
      if (!skipsRules(writer)) {
        const match = conflict.columns.map((col) => `${old(col)} = excluded.${identifier(col)}`).join(" AND ");
        const check = rowCheck(table, "update", writer, "v");
        const after = project(ruleColumns(check), (col) => set[col] ?? old(col));
        guards.push(
          guard(
            params,
            `SELECT ${rowFilter(table, "update", writer, OLD)} AS permitida_antes, ${after} FROM ${target} ${OLD}, (${values}) excluded WHERE ${match}`,
            `(v.permitida_antes AND ${check})`,
          ),
        );
      }
    }
    writes.push(
      params.statement(
        `INSERT INTO ${target} AS ${OLD} (${names.map(identifier).join(", ")}) ${values} WHERE true${onConflict}${returningClause(options)}`,
      ),
    );
  }
  return wrap(writer, guards, writes, options);
}

export function updateBatch(table: string, values: Row, where: Where, writer: Writer, options: WriteOptions = {}): Batch {
  const target = identifier(table);
  const params = new Params(table, writer);
  const row = normalize(table, values);
  const bound: Expressions = Object.fromEntries(
    Object.keys(row).filter((col) => row[col] !== undefined).map((col) => [col, params.bind(row[col], col)]),
  );
  const set: Expressions = {
    ...bound,
    ...FORCED[table]?.update?.({
      has: (col) => col in bound, next: (col) => bound[col] ?? old(col), old, person: isPerson(writer),
      submitting: options.submittingApplication !== undefined,
    }),
  };
  const filter = [`(${where(OLD, params.bind)})`, ...(skipsRules(writer) ? [] : [rowFilter(table, "update", writer, OLD)])].join(" AND ");
  const guards: Statement[] = [];
  if (!skipsRules(writer)) {
    const check = rowCheck(table, "update", writer, "v");
    guards.push(guard(params, `SELECT ${project(ruleColumns(check), (col) => set[col] ?? old(col))} FROM ${target} ${OLD} WHERE ${filter}`, check));
  }
  const write = params.statement(`UPDATE ${target} AS ${OLD} SET ${assignments(set)} WHERE ${filter}${returningClause(options)}`);
  return wrap(writer, guards, [write], options);
}

export function deleteBatch(table: string, where: Where, writer: Writer, options: WriteOptions = {}): Batch {
  const params = new Params(table, writer);
  const filter = [`(${where(OLD, params.bind)})`, ...(skipsRules(writer) ? [] : [rowFilter(table, "delete", writer, OLD)])].join(" AND ");
  const write = params.statement(`DELETE FROM ${identifier(table)} AS ${OLD} WHERE ${filter}${returningClause(options)}`);
  return wrap(writer, [], [write], options);
}

/**
 * Escrituras de muchas filas con una sola consulta (`json_each`), para importar listas largas. No corrige campos ni mira
 * permisos: solo para tablas sin `FORCED` y cuando la función del servidor ya comprobó el permiso.
 */
export const bulkBatch = (statements: Statement[], writer: Trusted | typeof SERVER): Batch => wrap(writer, [], statements, {});

// --- Errores -----------------------------------------------------------------------------------------

/** Traduce un error de D1 a los códigos de Postgres que ya usa la app. */
export function writeError(error: unknown): { code: string; message: string } {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes("lectura_cambiada")) return { code: "40001", message: "Los datos cambiaron mientras tanto" };
  if (text.includes("permiso_denegado")) return { code: "42501", message: "Sin permiso" };
  if (text.includes("UNIQUE constraint failed")) return { code: "23505", message: text };
  if (text.includes("FOREIGN KEY constraint failed")) return { code: "23503", message: text };
  if (text.includes("NOT NULL constraint failed")) return { code: "23502", message: text };
  if (text.includes("CHECK constraint failed")) return { code: "23514", message: text };
  // Mensaje de un disparador (RAISE). D1 lo envuelve: "D1_ERROR: mensaje: SQLITE_CONSTRAINT...".
  const raised = /^(?:D1_ERROR: )?(.*?): SQLITE_CONSTRAINT/.exec(text);
  return raised ? { code: "P0001", message: raised[1] } : { code: "XX000", message: text };
}
