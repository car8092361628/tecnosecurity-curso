// Datos ficticios para comparar la base de Postgres con la de D1. Siempre salen iguales.
let seed = 20270101;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const chance = (p) => random() < p;
const pick = (list) => list[Math.floor(random() * list.length)];
const id = (kind, n) => `${kind.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const make = (count, row) => Array.from({ length: count }, (_, n) => row(n));
/** Parejas sin repetir: la clave de tablas como inscripciones o membresías. */
const pairs = (count, left, right, row) => {
  const seen = new Map();
  for (let n = 0; n < count * 4 && seen.size < count; n++) {
    const a = pick(left);
    const b = pick(right);
    if (!seen.has(a.id + b.id)) seen.set(a.id + b.id, row(a, b, n));
  }
  return [...seen.values()];
};
const at = "2026-12-01T10:00:00.000Z";

const users = make(14, (n) => ({ id: id(1, n), email: `persona${n}@ejemplo.com` }));
const person = () => pick(users).id;
// La persona 0 es la superadministradora y la 13 no pertenece a nada.
const profiles = users.map((u, n) => ({ id: u.id, first_name: `Nombre${n}`, last_name: "Prueba", is_admin: n === 1, is_super_admin: n === 0 }));
const members = users.slice(1, 13);
const tenants = make(5, (n) => ({
  id: id(2, n), slug: `empresa-${n}`, name: `Empresa ${n}`, active: n !== 3, open_signup: n === 0 || n === 3, legal_name: "Razón social",
}));
const tenant_domains = make(4, (n) => ({ domain: `cursos${n}.ejemplo.com`, tenant_id: tenants[n].id }));
const memberships = pairs(32, members, tenants, (u, t, n) => ({ user_id: u.id, tenant_id: t.id, role: n % 4 === 0 ? "admin" : pick(["student", "instructor"]) }));
const instructors = pairs(18, members, tenants, (u, t, n) => ({
  user_id: u.id, tenant_id: t.id, slug: `instructor-${n}`, display_name: `Instructor ${n}`, status: pick(["approved", "approved", "pending", "rejected"]),
}));
const categories = make(8, (n) => ({ id: id(3, n), tenant_id: pick(tenants).id, slug: `tema-${n}`, name: `Tema ${n}` }));
const courses = make(30, (n) => {
  // Casi siempre el instructor lo es de esa empresa; a veces no, para probar el caso.
  const teacher = pick(instructors);
  const tenant_id = chance(0.85) ? teacher.tenant_id : pick(tenants).id;
  return {
    id: id(4, n), slug: `curso-${n}`, title: `Curso ${n}`, tenant_id, instructor_id: chance(0.8) ? teacher.user_id : null, published: chance(0.7),
    review_status: pick(["approved", "approved", "approved", "draft", "review", "returned"]), price_cents: pick([0, 0, 1500]),
  };
});
const course = () => pick(courses).id;
const course_licenses = pairs(12, tenants, courses, (t, c) => ({ tenant_id: t.id, course_id: c.id, seats: pick([null, 5]) }));
const enrollments = pairs(70, users, courses, (u, c) => ({
  user_id: u.id, course_id: c.id, tenant_id: chance(0.1) ? null : chance(0.75) ? c.tenant_id : pick(tenants).id,
}));
const sections = make(25, (n) => ({ id: id(5, n), course_id: course(), title: `Sección ${n}` }));
const lessons = make(50, (n) => ({
  id: id(6, n), course_id: course(), title: `Lección ${n}`, is_preview: chance(0.3), kind: pick(["video", "texto", "tarea"]),
}));
const progress = pairs(50, users, lessons, (u, l) => ({ user_id: u.id, lesson_id: l.id }));
const reviews = pairs(35, users, courses, (u, c) => ({ user_id: u.id, course_id: c.id, rating: pick([3, 4, 5]) }));
const lesson_questions = make(25, (n) => {
  const lesson = pick(lessons);
  return { id: id(7, n), lesson_id: lesson.id, course_id: lesson.course_id, user_id: person(), body: "¿Una pregunta?" };
});
const lesson_answers = make(25, (n) => ({ id: id(8, n), question_id: pick(lesson_questions).id, user_id: person(), body: "Una respuesta" }));
const assignment_submissions = pairs(30, users, lessons, (u, l, n) => ({
  id: id(9, n), lesson_id: l.id, course_id: l.course_id, user_id: u.id, grade: pick([null, 80]),
}));
const exams = courses.slice(0, 18).map((c, n) => ({ id: id(10, n), course_id: c.id, published: chance(0.7) }));
const exam_questions = make(30, (n) => ({ id: id(11, n), exam_id: pick(exams).id, prompt: "¿Cuál?", options: ["a", "b"], correct_index: 1 }));
const exam_attempts = make(35, (n) => ({
  id: id(12, n), exam_id: pick(exams).id, user_id: person(), deadline: at, answers: { a: 1 }, question_ids: [pick(exam_questions).id],
}));
const certificates = make(25, (n) => {
  const c = pick(courses);
  return {
    id: id(13, n), code: `TS-${n}`, user_id: chance(0.9) ? person() : null, first_name: "Ana", last_name: "Prueba", course_id: chance(0.8) ? c.id : null,
    course_title: "Curso", modality: "teorico", tenant_id: chance(0.8) ? c.tenant_id : pick(tenants).id, issued_at: "2026-12-01", expires_at: "2028-12-01",
  };
});
const groups = make(10, (n) => ({ id: id(14, n), tenant_id: pick(tenants).id, name: `Grupo ${n}` }));
const group_members = pairs(20, users, groups, (u, g) => ({ group_id: g.id, user_id: u.id }));
const group_courses = pairs(15, courses, groups, (c, g) => ({ group_id: g.id, course_id: c.id }));
const invitations = make(10, (n) => ({ id: id(15, n), tenant_id: pick(tenants).id, email: `invitado${n}@ejemplo.com` }));
const applications = pairs(18, users, [{ id: "company" }, { id: "instructor" }], (u, kind, n) => ({
  id: id(16, n), user_id: u.id, kind: kind.id, status: pick(["draft", "submitted", "needs_changes", "approved"]), id_number: String(1000 + n),
  tenant_id: chance(0.5) ? pick(tenants).id : null,
}));
const application_files = make(25, (n) => {
  const a = pick(applications).id;
  return { id: id(17, n), application_id: a, kind: "other", path: chance(0.8) ? `${a}/archivo.pdf` : `${pick(applications).id}/otro.pdf` };
});
const application_events = make(20, (n) => ({ id: n + 1, application_id: pick(applications).id, actor: person(), action: "created" }));
const academic_records = make(25, (n) => ({
  id: id(18, n), user_id: person(), kind: "degree", title: "Título", institution: "Universidad", start_date: "2020-01-01", end_date: "2024-01-01", year: 2024,
}));
const contact_codes = applications.slice(0, 3).map((a) => ({ application_id: a.id, email: "a@ejemplo.com", code_hash: "x", expires_at: at }));
const coupons = make(15, (n) => {
  const c = pick(courses);
  return { id: id(19, n), tenant_id: chance(0.8) ? c.tenant_id : pick(tenants).id, code: `CUPON${n}`, course_id: chance(0.7) ? c.id : null, percent_off: 10 };
});
const payments = make(30, (n) => ({
  id: id(20, n), tenant_id: pick(tenants).id, course_id: course(), user_id: person(), instructor_id: pick([null, person()]), provider_order_id: `O${n}`,
  status: "completed", amount_cents: 1500,
}));
const payouts = make(15, (n) => ({ id: id(21, n), tenant_id: pick(tenants).id, instructor_id: person(), amount_cents: 500 }));
const content_reports = make(12, (n) => ({
  id: id(22, n), reporter_id: pick([null, person()]), tenant_id: pick(tenants).id, target_type: "course", target_id: course(), reason: "otro",
}));
const platform_settings = [{ key: "modo_prueba", value: true }];
const audit_log = make(15, (n) => ({ id: n + 1, tenant_id: pick([null, pick(tenants).id]), entity: "courses", action: "update", changes: { title: "x" } }));
const app_errors = make(5, (n) => ({ id: n + 1, tenant_id: pick(tenants).id, source: "servidor", message: "falló" }));
const page_views = make(5, (n) => ({ id: n + 1, tenant_id: pick(tenants).id, path: "/" }));
const sales_leads = make(5, (n) => ({ id: n + 1, tenant_id: pick(tenants).id, name: "Ana", company: "Empresa", email: "ana@ejemplo.com" }));

// Casos que el azar casi nunca da: una licencia sin cupos y la tarea ya calificada de un alumno inscrito.
const licenseCourse = (l) => courses.find((c) => c.id === l.course_id);
const [fullLicense, scarceLicense] = course_licenses.filter((l) => licenseCourse(l).review_status === "approved" && licenseCourse(l).published && licenseCourse(l).tenant_id !== l.tenant_id);
const enroll = (row) => {
  const same = enrollments.findIndex((e) => e.user_id === row.user_id && e.course_id === row.course_id);
  if (same >= 0) enrollments.splice(same, 1);
  enrollments.push(row);
};
enroll({ user_id: users[13].id, course_id: fullLicense.course_id, tenant_id: fullLicense.tenant_id });
const taken = (l) => enrollments.filter((e) => e.course_id === l.course_id && e.tenant_id === l.tenant_id).length;
fullLicense.seats = taken(fullLicense);
// Un grupo con el curso sin cupos y otro con más personas que cupos libres.
const fullGroup = { id: id(14, 900), tenant_id: fullLicense.tenant_id, name: "Sin cupos" };
const scarceGroup = { id: id(14, 901), tenant_id: scarceLicense.tenant_id, name: "Con pocos cupos" };
groups.push(fullGroup, scarceGroup);
group_courses.push({ group_id: fullGroup.id, course_id: fullLicense.course_id });
const outsiders = users.filter((u) => !enrollments.some((e) => e.user_id === u.id && e.course_id === scarceLicense.course_id)).slice(0, 4);
group_members.push(...outsiders.map((u) => ({ group_id: scarceGroup.id, user_id: u.id })));
scarceLicense.seats = taken(scarceLicense) + 2;
const graded = lessons
  .filter((l) => l.kind === "tarea")
  .map((lesson) => ({ lesson, from: courses.find((c) => c.id === lesson.course_id && c.published) }))
  .map(({ lesson, from }) => ({ lesson, member: from && from.tenant_id !== tenants[3].id && memberships.find((m) => m.tenant_id === from.tenant_id && m.role === "student") }))
  .find(({ member }) => member);
enroll({ user_id: graded.member.user_id, course_id: graded.lesson.course_id, tenant_id: graded.member.tenant_id });
for (let n = assignment_submissions.length - 1; n >= 0; n--) {
  if (assignment_submissions[n].lesson_id === graded.lesson.id && assignment_submissions[n].user_id === graded.member.user_id) assignment_submissions.splice(n, 1);
}
assignment_submissions.push({ id: id(9, 900), lesson_id: graded.lesson.id, course_id: graded.lesson.course_id, user_id: graded.member.user_id, grade: 80 });

// --- Archivos ----------------------------------------------------------------------------------------
// Sin sorteos, para no cambiar el resto de los datos.
lessons.forEach((l, n) => { l.file_path = n % 2 ? `${l.course_id}/leccion-${n}.pdf` : null; });
assignment_submissions.forEach((s, n) => { s.file_path = n % 4 ? `${s.course_id}/${s.user_id}/entrega-${n}.pdf` : null; });
academic_records.forEach((r, n) => { r.document_path = n % 3 ? `${r.user_id}/titulo-${n}.pdf` : null; });
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const stored = new Map();
/** `stored_files` en D1 y `storage.objects` en Supabase. */
const store = (bucket, path, days = 30) => path && stored.set(`${bucket}|${path}`, { bucket, path, created_at: daysAgo(days) });
for (const l of lessons) store("course-files", l.file_path);
for (const s of assignment_submissions) store("submissions", s.file_path);
application_files.forEach((f, n) => n % 5 && store("application-files", f.path));
academic_records.forEach((r) => store("academic-files", r.document_path));
applications.forEach((a, n) => store("application-files", `${a.id}/suelto-${n}.pdf`, n % 2 ? 30 : 2));
users.slice(0, 12).forEach((u, n) => store("academic-files", `${u.id}/suelto-${n}.pdf`, n % 2 ? 30 : 2));
courses.forEach((c, n) => { store("course-files", `${c.id}/suelto-${n}.pdf`); store("submissions", `${c.id}/${users[n % users.length].id}/suelta-${n}.pdf`); });
tenants.forEach((t) => store("tenant-logos", `${t.id}/logo.png`));
export const FILES = [...stored.values()];

/** En orden de creación: cada tabla va después de las que necesita. */
export const DATA = {
  users, profiles, tenants, tenant_domains, memberships, instructors, categories, courses, course_licenses, enrollments, sections, lessons, progress,
  reviews, lesson_questions, lesson_answers, assignment_submissions, exams, exam_questions, exam_attempts, certificates, groups, group_members,
  group_courses, invitations, applications, application_files, application_events, academic_records, contact_codes, coupons, payments, payouts,
  content_reports, platform_settings, audit_log, app_errors, page_views, sales_leads,
};

export const SEATS = { fullLicense, fullGroup, scarceLicense, scarceGroup };
export { chance, pick };
