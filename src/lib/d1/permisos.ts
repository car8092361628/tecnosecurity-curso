// Permisos por fila de la base en D1: los mismos que las políticas RLS de supabase/*.sql.
//
// D1 no sabe quién hace la consulta, así que cada lectura o escritura hecha en nombre de una persona tiene
// que llevar la condición que devuelve `rowFilter` o `rowCheck`. Lo que no aparece en `RULES` está prohibido.
// tests/d1/equivalencia.mjs compara el resultado, fila por fila, con el de Postgres.
//
// Las condiciones usan siempre los mismos dos parámetros (ver `actorParams`):
//   ?1  id de la persona, o NULL si no inició sesión
//   ?2  1 si confirmó su código de verificación en dos pasos en esta sesión; si no, 0
// Los valores propios de cada consulta empiezan en ?3.

export type Actor = { userId: string | null; mfa: boolean };
export type Command = "select" | "insert" | "update" | "delete";

/** Recibe el alias de la fila y devuelve la condición en SQL. */
type Rule = (row: string) => string;

type TableRules = {
  select?: Rule;
  insert?: Rule;
  /** `using` decide qué filas se pueden cambiar y `check` cómo pueden quedar. */
  update?: { using: Rule; check: Rule };
  delete?: Rule;
  /** Quien no inició sesión también puede leer. */
  anon?: true;
  /** Columnas que nadie lee por esta vía; el servidor las consulta aparte, tras comprobar el permiso. */
  privateColumns?: readonly string[];
  /** Columnas que no se muestran a quien no inició sesión. */
  signedInColumns?: readonly string[];
};

export const UID = "?1";
const MFA = "?2 = 1";

// --- Quién es la persona -----------------------------------------------------------------------------

export const superAdmin = `(${MFA} AND EXISTS (SELECT 1 FROM profiles WHERE id = ${UID} AND is_super_admin = 1))`;

export const tenantAdmin = (tenant: string) =>
  `(${superAdmin} OR (${MFA} AND ${tenant} IN (SELECT tenant_id FROM memberships WHERE user_id = ${UID} AND role = 'admin')))`;

const approvedInstructor = (tenant: string) =>
  `(${MFA} AND ${tenant} IN (SELECT tenant_id FROM instructors WHERE user_id = ${UID} AND status = 'approved'))`;

const sharesTenantAsAdmin = (user: string) =>
  `(${MFA} AND EXISTS (SELECT 1 FROM memberships mine JOIN memberships theirs ON theirs.tenant_id = mine.tenant_id
    WHERE mine.user_id = ${UID} AND mine.role = 'admin' AND theirs.user_id = ${user}))`;

// --- De qué empresa o curso es cada cosa -------------------------------------------------------------

export const courseTenant = (course: string) => `(SELECT tenant_id FROM courses WHERE id = ${course})`;
const groupTenant = (group: string) => `(SELECT tenant_id FROM groups WHERE id = ${group})`;
const examCourse = (exam: string) => `(SELECT course_id FROM exams WHERE id = ${exam})`;
export const lessonCourse = (lesson: string) => `(SELECT course_id FROM lessons WHERE id = ${lesson})`;
export const questionCourse = (question: string) => `(SELECT course_id FROM lesson_questions WHERE id = ${question})`;

const coursePublished = (course: string) => `EXISTS (SELECT 1 FROM courses WHERE id = ${course} AND published = 1)`;

/** El curso es de la empresa o ella tiene una licencia. */
export const courseInTenant = (course: string, tenant: string) =>
  `(EXISTS (SELECT 1 FROM courses WHERE id = ${course} AND tenant_id = ${tenant})
    OR EXISTS (SELECT 1 FROM course_licenses WHERE course_id = ${course} AND tenant_id = ${tenant}))`;

// --- Qué puede hacer la persona con un curso ---------------------------------------------------------

/** Es el instructor del curso y sigue aprobado en esa empresa. */
const ownsCourse = (course: string) =>
  `(${MFA} AND EXISTS (SELECT 1 FROM courses oc
    JOIN instructors oi ON oi.user_id = oc.instructor_id AND oi.tenant_id = oc.tenant_id
    WHERE oc.id = ${course} AND oc.instructor_id = ${UID} AND oi.status = 'approved'))`;

export const editsCourse = (course: string) => `(${tenantAdmin(courseTenant(course))} OR ${ownsCourse(course)})`;

/** Inscripción vigente: curso publicado, empresas activas y la persona sigue siendo miembro. */
export const enrolled = (course: string) =>
  `EXISTS (SELECT 1 FROM enrollments en
    JOIN courses ec ON ec.id = en.course_id AND ec.published = 1
    JOIN tenants eo ON eo.id = ec.tenant_id AND eo.active = 1
    JOIN tenants et ON et.id = en.tenant_id AND et.active = 1
    JOIN memberships em ON em.tenant_id = en.tenant_id AND em.user_id = en.user_id
    WHERE en.user_id = ${UID} AND en.course_id = ${course} AND ${courseInTenant("en.course_id", "en.tenant_id")})`;

export const courseVisible = (course: string) =>
  `EXISTS (SELECT 1 FROM courses vc JOIN tenants vt ON vt.id = vc.tenant_id
    WHERE vc.id = ${course} AND vc.published = 1 AND (
      (vc.review_status NOT IN ('review', 'returned') AND (
        (vt.active = 1 AND vt.open_signup = 1)
        OR EXISTS (SELECT 1 FROM memberships vm WHERE vm.user_id = ${UID} AND ${courseInTenant("vc.id", "vm.tenant_id")})))
      OR EXISTS (SELECT 1 FROM enrollments ve WHERE ve.user_id = ${UID} AND ve.course_id = vc.id)))`;

// --- Piezas que se repiten ---------------------------------------------------------------------------

const all: Rule = () => "1";
const onlySuperAdmin: Rule = () => superAdmin;
const own: Rule = (r) => `${r}.user_id = ${UID}`;
const byTenantAdmin: Rule = (r) => tenantAdmin(`${r}.tenant_id`);
const or =
  (...rules: Rule[]): Rule =>
  (r) =>
    `(${rules.map((rule) => rule(r)).join(" OR ")})`;
const and =
  (...rules: Rule[]): Rule =>
  (r) =>
    `(${rules.map((rule) => rule(r)).join(" AND ")})`;
const same = (rule: Rule) => ({ using: rule, check: rule });
/** La misma regla para leer, crear, cambiar y borrar. */
const manage = (rule: Rule) => ({ select: rule, insert: rule, update: same(rule), delete: rule });

const ownOrSuperAdmin = or(own, onlySuperAdmin);
const editsRowCourse: Rule = (r) => editsCourse(`${r}.course_id`);
const enrolledInRowCourse: Rule = (r) => enrolled(`${r}.course_id`);
const adminOfRowCourse: Rule = (r) => tenantAdmin(courseTenant(`${r}.course_id`));
const editsRowExam: Rule = (r) => editsCourse(examCourse(`${r}.exam_id`));
const editsRowQuestion: Rule = (r) => editsCourse(questionCourse(`${r}.question_id`));
const adminOfRowGroup: Rule = (r) => tenantAdmin(groupTenant(`${r}.group_id`));
const memberOfRowTenant =
  (user: (row: string) => string): Rule =>
  (r) =>
    `EXISTS (SELECT 1 FROM memberships mt WHERE mt.user_id = ${user(r)} AND mt.tenant_id = ${r}.tenant_id)`;
const ownProgress = and(own, (r) => enrolled(lessonCourse(`${r}.lesson_id`)));
const ownsApplication = (application: string) =>
  `EXISTS (SELECT 1 FROM applications WHERE id = ${application} AND user_id = ${UID})`;
export const editsApplication: Rule = (r) =>
  `(${superAdmin} OR EXISTS (SELECT 1 FROM applications
    WHERE id = ${r}.application_id AND user_id = ${UID} AND status IN ('draft', 'needs_changes')))`;
export const viewsApplication: Rule = (r) => `(${superAdmin} OR ${ownsApplication(`${r}.application_id`)})`;

// --- Reglas por tabla --------------------------------------------------------------------------------

export const RULES: Readonly<Record<string, TableRules>> = {
  // Empresas
  tenants: {
    anon: true,
    privateColumns: ["instructor_share", "legal_name", "id_type", "id_number"],
    signedInColumns: ["whatsapp"],
    select: (r) => `(${r}.active = 1 OR ${tenantAdmin(`${r}.id`)})`,
    insert: onlySuperAdmin,
    update: same((r) => tenantAdmin(`${r}.id`)),
    delete: onlySuperAdmin,
  },
  tenant_domains: { ...manage(onlySuperAdmin), anon: true, select: all },
  memberships: {
    // Se entra a una empresa por invitación o registro libre, nunca escribiendo aquí.
    select: or(own, byTenantAdmin),
    delete: and(byTenantAdmin, (r) => `${r}.user_id <> ${UID}`),
  },
  invitations: manage(byTenantAdmin),
  groups: manage(byTenantAdmin),
  group_members: manage(adminOfRowGroup),
  group_courses: manage(adminOfRowGroup),
  course_licenses: { ...manage(onlySuperAdmin), select: byTenantAdmin },

  // Personas
  profiles: {
    select: (r) =>
      `(${r}.id = ${UID} OR ${superAdmin} OR ${sharesTenantAsAdmin(`${r}.id`)}
        OR EXISTS (SELECT 1 FROM exam_attempts pa WHERE pa.user_id = ${r}.id AND ${ownsCourse(examCourse("pa.exam_id"))}))`,
    update: same((r) => `${r}.id = ${UID}`),
  },
  instructors: {
    anon: true,
    privateColumns: ["payout_email"],
    select: or((r) => `${r}.status = 'approved'`, own, byTenantAdmin),
    insert: and(own, memberOfRowTenant(() => UID)),
    update: same(or(own, byTenantAdmin)),
    delete: byTenantAdmin,
  },
  academic_records: {
    select: or(ownOrSuperAdmin, (r) => sharesTenantAsAdmin(`${r}.user_id`)),
    insert: own,
    update: same(ownOrSuperAdmin),
    delete: ownOrSuperAdmin,
  },
  applications: {
    select: ownOrSuperAdmin,
    insert: own,
    update: same(ownOrSuperAdmin),
    delete: or(and(own, (r) => `${r}.status = 'draft'`), onlySuperAdmin),
  },
  application_files: {
    select: viewsApplication,
    insert: and(
      editsApplication,
      (r) => `substr(${r}.path, 1, length(${r}.application_id) + 1) = ${r}.application_id || '/'`,
    ),
    delete: editsApplication,
  },
  application_events: { select: viewsApplication },

  // Cursos
  categories: { ...manage(byTenantAdmin), anon: true, select: all },
  courses: {
    anon: true,
    select: or((r) => courseVisible(`${r}.id`), byTenantAdmin, (r) => `${r}.instructor_id = ${UID}`),
    insert: or(byTenantAdmin, (r) => `(${r}.instructor_id = ${UID} AND ${approvedInstructor(`${r}.tenant_id`)})`),
    update: {
      using: or(byTenantAdmin, (r) => ownsCourse(`${r}.id`)),
      check: or(byTenantAdmin, (r) => `(${r}.instructor_id = ${UID} AND ${approvedInstructor(`${r}.tenant_id`)})`),
    },
    delete: or(
      byTenantAdmin,
      (r) => `(${ownsCourse(`${r}.id`)} AND ${r}.published = 0 AND ${r}.review_status <> 'approved')`,
    ),
  },
  sections: {
    ...manage(editsRowCourse),
    anon: true,
    select: or((r) => courseVisible(`${r}.course_id`), editsRowCourse),
  },
  lessons: {
    ...manage(editsRowCourse),
    anon: true,
    select: or(
      editsRowCourse,
      (r) => `(${r}.is_preview = 1 AND ${courseVisible(`${r}.course_id`)})`,
      enrolledInRowCourse,
    ),
  },
  enrollments: {
    select: or(own, adminOfRowCourse, byTenantAdmin, (r) => ownsCourse(`${r}.course_id`)),
    insert: and(
      (r) => coursePublished(`${r}.course_id`),
      or(
        and(byTenantAdmin, memberOfRowTenant((r) => `${r}.user_id`)),
        // Un curso con precio solo se toma gratis si lo ofrece otra empresa con licencia.
        and(own, memberOfRowTenant(() => UID), (r) =>
          `(${r}.tenant_id IS NOT ${courseTenant(`${r}.course_id`)}
            OR EXISTS (SELECT 1 FROM courses WHERE id = ${r}.course_id AND price_cents = 0))`,
        ),
      ),
    ),
    delete: or(adminOfRowCourse, byTenantAdmin),
  },
  progress: {
    select: or(own, (r) => tenantAdmin(courseTenant(lessonCourse(`${r}.lesson_id`)))),
    insert: ownProgress,
    update: { using: own, check: ownProgress },
    delete: own,
  },
  reviews: {
    anon: true,
    select: or((r) => courseVisible(`${r}.course_id`), own, adminOfRowCourse),
    insert: and(own, enrolledInRowCourse),
    update: same(own),
    delete: or(own, adminOfRowCourse),
  },
  lesson_questions: {
    select: or(enrolledInRowCourse, editsRowCourse),
    insert: and(own, or(enrolledInRowCourse, editsRowCourse)),
    update: same(own),
    delete: or(own, editsRowCourse),
  },
  lesson_answers: {
    select: or((r) => enrolled(questionCourse(`${r}.question_id`)), editsRowQuestion),
    insert: and(own, or((r) => enrolled(questionCourse(`${r}.question_id`)), editsRowQuestion)),
    update: same(own),
    delete: or(own, editsRowQuestion),
  },
  assignment_submissions: {
    select: or(own, editsRowCourse),
    insert: own,
    update: same(or(own, editsRowCourse)),
    delete: or(and(own, (r) => `${r}.grade IS NULL`), editsRowCourse),
  },

  // Exámenes y certificados
  exams: {
    ...manage(editsRowCourse),
    anon: true,
    select: or(
      editsRowCourse,
      (r) =>
        `(${r}.published = 1 AND EXISTS (SELECT 1 FROM courses xc WHERE xc.id = ${r}.course_id AND xc.published = 1
          AND (${courseVisible("xc.id")} OR xc.instructor_id = ${UID})))`,
    ),
  },
  exam_questions: manage(editsRowExam),
  exam_attempts: { select: or(own, editsRowExam), delete: editsRowExam },
  certificates: {
    select: or(own, byTenantAdmin),
    insert: and(byTenantAdmin, (r) => `(${r}.course_id IS NULL OR ${courseTenant(`${r}.course_id`)} = ${r}.tenant_id)`),
    update: {
      using: byTenantAdmin,
      check: and(byTenantAdmin, (r) => `(${r}.course_id IS NULL OR ${courseTenant(`${r}.course_id`)} = ${r}.tenant_id)`),
    },
    delete: byTenantAdmin,
  },

  // Cobros: los pagos solo los escribe el servidor
  payments: { select: or(own, (r) => `${r}.instructor_id = ${UID}`, byTenantAdmin) },
  payouts: {
    select: or((r) => `${r}.instructor_id = ${UID}`, byTenantAdmin),
    insert: byTenantAdmin,
    delete: byTenantAdmin,
  },
  coupons: {
    ...manage(byTenantAdmin),
    insert: and(byTenantAdmin, (r) => `(${r}.course_id IS NULL OR ${courseTenant(`${r}.course_id`)} = ${r}.tenant_id)`),
  },

  // Administración general
  platform_settings: manage(onlySuperAdmin),
  audit_log: { select: or(onlySuperAdmin, (r) => `(${r}.tenant_id IS NOT NULL AND ${tenantAdmin(`${r}.tenant_id`)})`) },
  app_errors: { select: onlySuperAdmin, update: same(onlySuperAdmin), delete: onlySuperAdmin },
  page_views: { select: onlySuperAdmin },
  sales_leads: { select: onlySuperAdmin, update: same(onlySuperAdmin), delete: onlySuperAdmin },
  content_reports: {
    select: or(onlySuperAdmin, (r) => `${r}.reporter_id = ${UID}`),
    update: same(onlySuperAdmin),
    delete: onlySuperAdmin,
  },
  // users y contact_codes no están: solo los usa el servidor.
};

const DENIED = "0";

const rulesFor = (table: string, actor: Actor, command: Command): TableRules | undefined => {
  const rules = Object.hasOwn(RULES, table) ? RULES[table] : undefined;
  if (!actor.userId && !(rules?.anon && command === "select")) return undefined;
  return rules;
};

/** Parámetros ?1 y ?2 que necesitan todas las condiciones. */
export const actorParams = (actor: Actor): [string | null, 0 | 1] => [
  actor.userId,
  actor.userId && actor.mfa ? 1 : 0,
];

/**
 * Condición para las filas que ya existen: cuáles puede leer, cambiar o borrar la persona.
 * `row` es el alias de la fila; no uses el nombre de la tabla, porque las subconsultas lo podrían tapar.
 * Como en Postgres, para cambiar o borrar una fila también hay que poder verla.
 */
export function rowFilter(table: string, command: Exclude<Command, "insert">, actor: Actor, row: string): string {
  const rules = rulesFor(table, actor, command);
  if (!rules?.select) return DENIED;
  const visible = rules.select(row);
  if (command === "select") return visible;
  const rule = command === "update" ? rules.update?.using : rules.delete;
  return rule ? `(${visible} AND ${rule(row)})` : DENIED;
}

/**
 * Condición que debe cumplir una fila nueva, o una cambiada tal como quedaría, antes de escribirla.
 * `row` es el alias de esos valores.
 */
export function rowCheck(table: string, command: "insert" | "update", actor: Actor, row: string): string {
  const rules = rulesFor(table, actor, command);
  if (command === "insert") return rules?.insert?.(row) ?? DENIED;
  return rules?.update && rules.select ? `(${rules.select(row)} AND ${rules.update.check(row)})` : DENIED;
}

/** Puede intentar esa operación sobre la tabla. Si no, Postgres responde con un error en lugar de ninguna fila. */
export const reachable = (table: string, command: Command, actor: Actor): boolean => rulesFor(table, actor, command)?.select !== undefined;

/** Columnas que la persona no puede leer de la tabla. */
export function hiddenColumns(table: string, actor: Actor): readonly string[] {
  const rules = Object.hasOwn(RULES, table) ? RULES[table] : undefined;
  return [...(rules?.privateColumns ?? []), ...(actor.userId ? [] : (rules?.signedInColumns ?? []))];
}
