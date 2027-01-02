// Llama a las funciones que escriben (exámenes, pagos, miembros, solicitudes...) en D1 y en Postgres y compara lo que
// responden y lo que dejan guardado. Necesita lo mismo que equivalencia.mjs. MUESTRA=1 prueba más casos; DETALLE=5 muestra
// 5 diferencias y qué respondió cada función.
//   node --experimental-strip-types --test tests/d1/acciones.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { ACTIONS, callAction } from "../../src/lib/d1/acciones.ts";
import { SERVER } from "../../src/lib/d1/escritura.ts";
import { validId } from "../../src/lib/d1/solicitudes.ts";
import { DATA, chance, pick } from "./datos.mjs";

const ROUNDS = process.env.MUESTRA === "1" ? 10 : 1;
const after = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
const inDays = (days) => after(days * 1440).slice(0, 10);
/** Una hora que se calcula al ejecutar cada caso: con muchos casos, entre prepararlos y ejecutarlos pasan minutos. */
const inMinutes = (minutes) => `{{${minutes}}}`;
const withTimes = (sql) => sql.replace(/\{\{(-?\d+)\}\}/g, (_, minutes) => after(Number(minutes)));
let created = 0;
const newId = () => `000000ee-0000-4000-8000-${(++created).toString(16).padStart(12, "0")}`;
const as = (user, mfa = true) => ({ userId: user.id ?? user, mfa });
const NOBODY = { userId: null, mfa: false };
const literal = (value) => (typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value));
const insert = (table, row) => `insert into ${table} (${Object.keys(row)}) values (${Object.values(row).map(literal)})`;
const change = (table, values, where) => `update ${table} set ${Object.entries(values).map(([c, v]) => `${c} = ${literal(v)}`)} where ${where}`;
const remove = (table, where = "true") => `delete from ${table} where ${where}`;

// --- Más datos: exámenes con alumnos en regla --------------------------------------------------------
const root = DATA.users[0];
const active = DATA.tenants.filter((t) => t.active).map((t) => t.id);
const ready = DATA.exams.flatMap((exam) => {
  const course = DATA.courses.find((c) => c.id === exam.course_id);
  const member = DATA.memberships.find((m) => m.tenant_id === course.tenant_id);
  if (!active.includes(course.tenant_id) || !member) return [];
  Object.assign(course, { published: true, review_status: "approved" });
  Object.assign(exam, { published: true, requires_lessons: chance(0.7), pass_score: pick([50, 70]), max_attempts: 2, modality: pick(["teorico", "teorico-practico"]) });
  for (let n = 0; n < 3; n++) {
    DATA.exam_questions.push({ id: newId(), exam_id: exam.id, prompt: "¿Cuál?", options: ["a", "b", "c"], correct_index: pick([0, 1, 2]) });
  }
  const user_id = member.user_id;
  DATA.enrollments = DATA.enrollments.filter((e) => e.user_id !== user_id || e.course_id !== course.id);
  DATA.enrollments.push({ user_id, course_id: course.id, tenant_id: course.tenant_id });
  for (const l of DATA.lessons.filter((x) => x.course_id === course.id)) {
    if (!DATA.progress.some((p) => p.user_id === user_id && p.lesson_id === l.id)) DATA.progress.push({ user_id, lesson_id: l.id });
  }
  DATA.exam_attempts = DATA.exam_attempts.filter((a) => a.user_id !== user_id || a.exam_id !== exam.id);
  return [{ exam, course, user_id, questions: DATA.exam_questions.filter((q) => q.exam_id === exam.id) }];
});
// Cada tabla lleva las mismas columnas en todas sus filas.
for (const exam of DATA.exams) for (const [c, v] of Object.entries({ requires_lessons: true, pass_score: 70, max_attempts: 2, modality: "teorico" })) exam[c] ??= v;
for (const t of DATA.tenants) t.instructor_share = pick([0, 33, 70]);

const { LOAD, db, postgres, quote } = await import("./bases.mjs");
const { TRACK, comparableRows, currentRow, likeD1, normal, pgName, prepareSqlite, run, touchedRows } = await import("./cambios.mjs");

// --- Casos: unos cambios previos y una o varias llamadas seguidas ------------------------------------
const cases = [];
/** Los cambios previos son los mismos en las dos bases, salvo si dan `{ postgres, sqlite }` (las listas se escriben distinto). */
const add = (before, ...steps) => cases.push({ before, steps: steps.map(([name, args, caller]) => ({ name, args, caller })) });
const repeat = (times, action) => { for (let n = 0; n < times * ROUNDS; n++) action(n); };

// Exámenes
function attempt(r, { question_ids, ...values } = {}) {
  const row = { id: newId(), exam_id: r.exam.id, user_id: r.user_id, deadline: inMinutes(20), ...values };
  if (!question_ids) return insert("exam_attempts", row);
  return { postgres: insert("exam_attempts", { ...row, question_ids: `{${question_ids}}` }), sqlite: insert("exam_attempts", { ...row, question_ids: JSON.stringify(question_ids) }) };
}
for (const r of ready) {
  const start = ["start_exam_attempt", { p_exam: r.exam.id }, as(r.user_id, chance(0.5))];
  const own = `user_id = '${r.user_id}'`;
  const thisExam = `id = '${r.exam.id}'`;
  const noQuestions = remove("exam_questions", `exam_id = '${r.exam.id}'`);
  const done = { submitted_at: inMinutes(-5), passed: false };
  add([], start, start);
  add([change("exams", { published: false }, thisExam)], start);
  add([change("courses", { published: false }, `id = '${r.course.id}'`)], start);
  add([remove("progress", own), change("exams", { requires_lessons: true }, thisExam)], start);
  add([remove("progress", own), change("exams", { requires_lessons: false, questions_per_attempt: 2 }, thisExam)], start);
  add([noQuestions], start);
  add([remove("enrollments", own)], start);
  add([change("tenants", { active: false }, `id = '${r.course.tenant_id}'`)], start);
  add([attempt(r)], start);
  add([attempt(r, { deadline: inMinutes(-1) })], start);
  add([attempt(r, { ...done, passed: true })], start);
  add([attempt(r, done), attempt(r, done)], start);
  add([], ["start_exam_attempt", { p_exam: r.exam.id }, as(pick(DATA.users))]);

  const answers = (right) => Object.fromEntries(
    r.questions.map((q) => [q.id, chance(right) ? pick([q.correct_index, String(q.correct_index)]) : pick([9, "x", null, -1, [1], "", true])]),
  );
  const submit = (before, values, p_answers, user = r.user_id) => {
    const id = newId();
    const step = ["submit_exam_attempt", { p_attempt: id, p_answers }, as(user, chance(0.5))];
    add([...before, attempt(r, { id, ...values })], step, step);
  };
  repeat(4, () => submit([], {}, answers(pick([0.3, 0.6, 1]))));
  submit([], { deadline: inMinutes(-1) }, answers(1));
  submit([], { deadline: inMinutes(-3) }, answers(1));
  submit([], { question_ids: r.questions.slice(1).map((q) => q.id) }, answers(0.8));
  submit([], { ...done, score: 40 }, answers(1));
  submit([], {}, answers(1), pick(DATA.users).id);
  submit([], {}, pick([null, [1], 5, {}]));
  submit([change("exams", { published: false }, thisExam)], {}, answers(1));
  submit([change("exams", { hours: 8 }, thisExam), change("tenants", { cert_prefix: "ACME" }, "true")], {}, answers(1));
  submit([remove("memberships", own)], {}, answers(1));
  submit([change("profiles", { first_name: "" }, `id = '${r.user_id}'`)], {}, answers(1));
  submit([change("certificates", { user_id: r.user_id, course_id: r.course.id, revoked: chance(0.5) }, `code = '${pick(DATA.certificates).code}'`)], {}, answers(1));
  submit([noQuestions], {}, answers(1));
}

// Pagos
repeat(350, () => {
  const order = `PEDIDO-${created}`;
  const user_id = chance(0.95) ? pick(DATA.users).id : null;
  const tenant_id = pick(active);
  const provider = pick(["paypal", "transferencia"]);
  const offered = DATA.courses.filter((c) => c.tenant_id === tenant_id);
  const courses = new Set(Array.from({ length: pick([1, 1, 2, 3, 4]) }, () => pick(chance(0.85) ? offered : DATA.courses).id));
  const fresh = chance(0.6);
  const lines = [...courses].map((course_id) => {
    const amount_cents = pick([0, 1, 999, 1500, 1500, 3333]);
    const status = fresh ? (provider === "paypal" ? "created" : "pending") : pick(["completed", "completed", "completed", "refunded", "failed", "cancelled", "pending"]);
    return {
      id: newId(), tenant_id, course_id: chance(0.97) ? course_id : null, user_id, provider, provider_order_id: order, status, amount_cents,
      currency: chance(0.95) ? "USD" : "EUR", coupon_id: chance(0.4) ? pick(DATA.coupons).id : null, instructor_share: pick([0, 33, 70]),
      refunded_cents: status === "completed" && chance(0.3) ? Math.floor(amount_cents / 3) : 0,
    };
  });
  const total = lines.reduce((sum, l) => sum + l.amount_cents, 0);
  const bought = fresh || !user_id ? [] : lines.filter((l) => l.status === "completed" && offered.some((c) => c.id === l.course_id));
  const before = [
    change("coupons", { max_uses: pick([null, 1, 2]) }, "true"),
    ...lines.map((l) => insert("payments", l)),
    ...(user_id && chance(0.4) ? [remove("enrollments", `user_id = '${user_id}'`)] : []),
    ...bought.map((l) => `${insert("enrollments", { user_id, course_id: l.course_id, tenant_id })} on conflict do nothing`),
  ];
  const p_actor = pick([root.id, null]);
  const step = () => {
    if (provider === "transferencia" && chance(0.8)) {
      const p_tenant = chance(0.95) ? tenant_id : pick(active);
      return chance(0.6)
        ? ["confirm_transfer", { p_order: order, p_tenant, p_reference: pick([null, "  Recibo 12  ", "x".repeat(120)]), p_actor }, SERVER]
        : ["void_transfer", { p_order: order, p_tenant, p_actor }, SERVER];
    }
    if (chance(0.45)) {
      const p_amount_cents = chance(0.9) ? total : total + 1;
      return ["complete_order", { p_order: order, p_capture: pick(["CAPTURA", null]), p_currency: chance(0.95) ? "USD" : "EUR", p_amount_cents }, SERVER];
    }
    const args = { p_order: chance(0.97) ? order : "NINGUNO", p_total: pick([null, total, total + 5, 1, Math.floor(total / 2), lines[0].amount_cents, 0]) };
    if (chance(0.4)) args.p_by_payment = Object.fromEntries(lines.filter(() => chance(0.6)).map((l) => [l.id, pick([0, 1, l.amount_cents, Math.floor(l.amount_cents / 2)])]));
    return ["refund_order", args, SERVER];
  };
  add(before, ...Array.from({ length: pick([1, 2, 3]) }, step));
});
repeat(6, () => {
  const redeem = ["redeem_coupon", { p_coupon: chance(0.9) ? pick(DATA.coupons).id : newId() }, SERVER];
  add([change("coupons", { max_uses: pick([null, 1]) }, "true")], redeem, redeem);
});

// Empresas y miembros
const anyone = () => as(pick(DATA.users), chance(0.85));
const adminOf = (tenant) => as(pick([root.id, ...DATA.memberships.filter((m) => m.tenant_id === tenant && m.role === "admin").map((m) => m.user_id)]), chance(0.9));
const callerFor = (tenant) => (chance(0.85) ? adminOf(tenant) : anyone());
const anyTenant = () => pick(DATA.tenants).id;
repeat(15, () => add([], ["join_tenant", { p_tenant: anyTenant() }, anyone()]));
repeat(20, (n) => {
  const args = {
    p_name: pick(["  Nueva  ", "Empresa Ñandú", ""]), p_slug: pick([` Nueva-${n} `, "empresa-1", "MAL SLUG"]), p_domain: pick([null, "", " Nueva.Ejemplo.com ", "cursos1.ejemplo.com"]),
    p_admin_email: pick([null, "", ` ${pick(DATA.users).email.toUpperCase()} `, "nadie@ejemplo.com"]),
  };
  add([], ["create_tenant", args, chance(0.9) ? as(root) : anyone()]);
});
const NAMES = [{ first_name: "", last_name: "" }, { first_name: "Ñ", last_name: "" }, { first_name: "Águeda  Muñoz", last_name: "¡Ü!" }, { first_name: "Ana".repeat(40), last_name: "" }];
repeat(250, () => {
  const member = pick(DATA.memberships);
  const p_tenant = chance(0.85) ? member.tenant_id : anyTenant();
  const user = chance(0.85) ? DATA.users.find((u) => u.id === member.user_id) : pick(DATA.users);
  const p_email = chance(0.95) ? pick([user.email, ` ${user.email.toUpperCase()}`]) : "nadie@ejemplo.com";
  const before = [
    ...(chance(0.3) ? [remove("memberships", `tenant_id = '${p_tenant}' and role = 'admin' and user_id <> '${user.id}'`)] : []),
    ...(chance(0.3) ? [remove("instructors", `tenant_id = '${p_tenant}'`)] : []),
    ...(chance(0.3) ? [change("profiles", pick(NAMES), `id = '${user.id}'`)] : []),
  ];
  const step = () => ["set_member_role", { p_tenant, p_email, p_role: pick(["admin", "instructor", "instructor", "student", "student", chance(0.2) ? "jefe" : "student"]) }, chance(0.1) ? as(user.id) : callerFor(p_tenant)];
  add(before, step(), step());
});
repeat(60, () => {
  const invitation = pick(DATA.invitations);
  const user = pick(DATA.users);
  const groups = DATA.groups.filter((g) => g.tenant_id === invitation.tenant_id);
  const values = {
    email: user.email, first_name: pick(["", "Ana"]), last_name: pick(["", "Ruiz"]), group_id: groups.length && chance(0.7) ? pick(groups).id : null,
    claimed_at: chance(0.1) ? "2026-12-02T00:00:00.000Z" : null,
  };
  const names = chance(0.5) ? [change("profiles", { first_name: pick(["", "Eva"]), last_name: "" }, `id = '${user.id}'`)] : [];
  const accept = ["accept_invitation", { p_tenant: invitation.tenant_id }, chance(0.9) ? as(user.id) : anyone()];
  add([change("invitations", values, `id = '${invitation.id}'`), ...names], accept, accept);
});
repeat(60, () => {
  const p_tenant = anyTenant();
  const members = DATA.memberships.filter((m) => m.tenant_id === p_tenant).map((m) => DATA.users.find((u) => u.id === m.user_id).email);
  const groups = [...DATA.groups.filter((g) => g.tenant_id === p_tenant).map((g) => g.name), "Turno Ñ", "Turno 2", "", null];
  const people = [...members, ...DATA.invitations.map((i) => i.email), "nuevo@ejemplo.com", " NUEVO@ejemplo.com ", "otro@ejemplo.com"];
  const row = () => ({
    email: chance(0.93) ? pick(people) : pick(["", null, "mal", "a@b", "a b@c.com"]),
    ...(chance(0.8) ? { first_name: pick(["Ana", " Eva ", "", "x".repeat(90)]), last_name: pick(["Ruiz", ""]) } : {}),
    ...(chance(0.5) ? { group: pick(groups) } : {}),
  });
  const before = chance(0.4) ? [change("profiles", { first_name: "", last_name: "" }, "true")] : [];
  add(before, ["import_members", { p_tenant, p_rows: Array.from({ length: pick([0, 1, 5, 12]) }, row) }, callerFor(p_tenant)]);
});
for (const size of [2001, 2000]) {
  add([], ["import_members", { p_tenant: active[0], p_rows: Array.from({ length: size }, (_, n) => ({ email: `masivo${n}@ejemplo.com`, group: `G${n % 7}` })) }, as(root)]);
}

// Solicitudes
const FILES = { company: ["id_document", "selfie", "registration", "authorization_letter"], instructor: ["id_document", "selfie", "sample_lesson"] };
const GOOD = {
  country: "BO", id_type: "NIT", id_number: "987654321", legal_name: "Razón S.A.", trade_name: "Comercial", desired_slug: "comercial", legal_rep_name: "Ana Representante",
  legal_rep_id: "12-345-6", billing_address: "Calle Falsa 123", display_name: "Águeda Muñoz", specialty: "Seguridad", bio: "Ñ".repeat(50), paypal_email: "pago@ejemplo.com",
  contact_email: "Hola@Empresa.com", phone: "+591 700 12345", terms_accepted: true, copyright_accepted: true, check_identity: true, check_documents: true,
};
const BAD = {
  country: ["DO", "PE"], id_type: ["RNC", "RUC"], id_number: ["", "12", "1000"], legal_name: [""], trade_name: ["x"], desired_slug: ["", "www", "empresa-1", "a"],
  legal_rep_name: [""], legal_rep_id: ["1-2-3"], billing_address: ["corta"], display_name: ["Ana"], specialty: [""], bio: ["corta"], paypal_email: ["mal", "a@b.c0m"],
  contact_email: ["ana@Gmail.com", "mal", ""], phone: ["12-34"], terms_accepted: [false], copyright_accepted: [false], check_identity: [false], check_documents: [false],
};
const STATUSES = ["draft", "submitted", "needs_changes", "in_review", "approved", "rejected", "suspended"];
repeat(420, () => {
  const a = pick(DATA.applications);
  const mine = { p_application: a.id };
  const review = (p_action) => ["review_application", { ...mine, p_action, p_note: pick([null, "no", "  Falta un documento  ", "Motivo suficiente"]) }, chance(0.95) ? as(root, chance(0.97)) : anyone()];
  const owner = chance(0.93) ? as(a.user_id, chance(0.5)) : anyone();
  const [usual, flow] = pick([
    [["draft", "needs_changes"], [["application_problems", mine, chance(0.8) ? owner : as(root)], ["submit_application", mine, owner]]],
    [["draft", "needs_changes"], [["submit_application", mine, owner], review("start_review"), review("approve"), review("suspend"), review("reactivate")]],
    [["submitted", "in_review"], [review("approve"), review("approve")]],
    [["approved"], [review("suspend"), review("reactivate")]],
    [["submitted", "in_review"], [review("request_changes"), ["submit_application", mine, owner]]],
    [["submitted", "in_review"], [review(pick(["reject", "start_review", "otra"])), review("reject")]],
    [["approved"], [["confirm_revalidation", mine, owner], ["confirm_revalidation", mine, owner]]],
    [["approved"], [["enforce_revalidation", {}, pick([SERVER, SERVER, as(root), anyone()])]]],
  ]);
  const values = { ...GOOD, status: pick(chance(0.8) ? usual : STATUSES), email_verified_at: chance(0.5) ? "2026-12-02T00:00:00.000Z" : null, tenant_id: chance(0.85) ? pick(active) : null };
  if (chance(0.4)) for (let n = 0; n < pick([1, 1, 3]); n++) {
    const column = pick(Object.keys(BAD));
    values[column] = pick(BAD[column]);
  }
  // Van aparte y después: en Postgres, aprobar con un cambio directo ya pone estas fechas.
  const dates = { approved_at: "2026-10-02T00:00:00.000Z", revalidate_by: flow[0][0].includes("revalidation") ? pick([-40, -31, -30, 10, 30, 31, 200].map(inDays)) : null };
  const twin = DATA.applications.find((o) => o.id !== a.id && o.kind === a.kind);
  add([
    remove("application_files", `application_id = '${a.id}'`),
    change("applications", { status: "draft" }, "status <> 'rejected'"),
    change("applications", values, `id = '${a.id}'`),
    change("applications", dates, `id = '${a.id}'`),
    ...FILES[a.kind].filter(() => chance(0.95)).map((kind) => insert("application_files", { id: newId(), application_id: a.id, kind, path: `${a.id}/x.pdf` })),
    ...(chance(0.9) ? [insert("academic_records", { id: newId(), user_id: a.user_id, kind: "degree", title: "Título", institution: "Universidad" })] : []),
    ...(chance(0.2) ? [insert("platform_settings", { key: "verify_contact_email", value: "true" })] : []),
    ...(chance(0.1) ? [change("applications", { country: "CO", id_type: pick(["NIT", "OTRO"]), id_number: "987654321", desired_slug: "comercial", status: "submitted" }, `id = '${twin.id}'`)] : []),
    ...(chance(0.1) ? [change("applications", { country: "BO", id_type: "NIT", id_number: "55555555", status: "submitted" }, `id = '${twin.id}'`), change("applications", { id_number: "55555555", status: "draft" }, `id = '${a.id}'`)] : []),
  ], ...flow);
});
const hash = (code, application) => createHash("sha256").update(`${code}:${application}`).digest("hex");
repeat(120, () => {
  const a = pick(DATA.applications);
  const code = {
    application_id: a.id, email: pick(["hola@empresa.com", "hola@empresa.com", "hola@empresa.com", "otro@empresa.com"]), code_hash: hash("123456", a.id),
    expires_at: inMinutes(pick([10, 10, 10, -1])), attempts: pick([0, 0, 4, 5]), sent_count: pick([1, 4, 5]), sent_at: pick([inMinutes(0), inMinutes(-2), inMinutes(-2), after(-2000)]),
  };
  const before = [
    remove("contact_codes"),
    change("applications", { status: pick(STATUSES), contact_email: pick(["Hola@Empresa.com", "Hola@Empresa.com", "Hola@Empresa.com", "mal"]) }, `id = '${a.id}'`),
    change("applications", { approved_at: null, revalidate_by: null }, `id = '${a.id}'`),
    ...(chance(0.85) ? [insert("contact_codes", code)] : []),
  ];
  const verify = () => ["verify_contact_code", { p_application: a.id, p_code: pick(["123456", "12 34-56", "000000", "", null]) }, chance(0.93) ? as(a.user_id, chance(0.5)) : anyone()];
  const store = ["store_contact_code", { p_application: a.id, p_user: chance(0.93) ? a.user_id : pick(DATA.users).id, p_hash: "nuevo" }, SERVER];
  add(before, ...(chance(0.6) ? [verify(), verify()] : [store, store]));
});

// Visitas, errores y mensajes
const now = inMinutes(0);
const many = (count, table, row) => Array.from({ length: count }, () => insert(table, row));
const visitor = () => pick([anyone(), NOBODY]);
repeat(40, () => {
  const view = {
    p_tenant: pick([null, anyTenant(), newId()]), p_path: pick(["/cursos?x=1#y", "/a#b?c", "sin-barra", null, `/${"ñ".repeat(400)}`]), p_referrer: pick([null, "", "google.com"]),
    p_device: pick(["movil", "tableta", "otro", null]), p_visitor: pick([null, "", "v1", "v".repeat(50)]),
  };
  add([], ["track_view", view, visitor()]);
  const error = {
    p_tenant: pick([null, anyTenant()]), p_source: pick(["servidor", "x", null]), p_message: pick(["Falló", "  ", null, "é".repeat(1100)]), p_digest: pick([null, "d"]),
    p_path: pick([null, "/a?b"]), p_stack: pick([null, "s".repeat(5000)]), p_user_agent: pick([null, "u".repeat(400)]),
  };
  add([], ["log_error", error, visitor()]);
  const lead = {
    p_tenant: pick([null, anyTenant(), newId()]), p_name: pick(["  Ana  ", "A", null]), p_company: "Empresa", p_email: pick([" ANA@Otra.com ", "ana@otra.com", "mal", null]),
    ...(chance(0.7) ? { p_phone: "1".repeat(50), p_country: pick([null, "Bolivia"]), p_employees: pick(["", "1-20", "mil", null]), p_message: "m".repeat(2100) } : {}),
  };
  add(chance(0.3) ? many(3, "sales_leads", { name: "Ana", company: "Empresa", email: "ana@otra.com" }) : [], ["submit_sales_lead", lead, visitor()]);
});
const view = (p_visitor) => ["track_view", { p_tenant: null, p_path: "/", p_referrer: null, p_device: null, p_visitor }, anyone()];
const failure = { p_tenant: null, p_source: null, p_message: "x", p_digest: null, p_path: null, p_stack: null, p_user_agent: null };
add(many(60, "page_views", { path: "/", visitor: "v1", created_at: now }), view("v1"), view("v2"));
add(many(600, "page_views", { path: "/", created_at: now }), view("v2"));
add(many(300, "app_errors", { source: "servidor", message: "x", created_at: now }), ["log_error", failure, anyone()]);
add(many(30, "sales_leads", { name: "Ana", company: "Empresa", email: "x@x.com", created_at: now }), ["submit_sales_lead", { p_tenant: null, p_name: "Ana", p_company: "Empresa", p_email: "b@b.com" }, anyone()]);
repeat(60, () => {
  const course = pick(DATA.courses);
  const teacher = pick(DATA.instructors);
  const [p_type, p_target, p_tenant] = pick([
    ["course", course.id, course.tenant_id], ["instructor", teacher.user_id, teacher.tenant_id], ["otro", course.id, course.tenant_id], ["course", newId(), course.tenant_id],
  ]);
  const who = anyone();
  const sent = { reporter_id: who.userId, target_type: "course", target_id: newId(), reason: "otro", status: "reviewed", created_at: now };
  const report = ["submit_report", { p_tenant, p_type, p_target, p_reason: pick(["otro", "fraude", "fraude", "raro"]), p_details: pick([null, "  Detalle  "]) }, who];
  add(chance(0.2) ? many(pick([4, 5]), "content_reports", sent) : [], report, report);
});
for (const who of [as(root), as(root, false), anyone(), SERVER]) {
  const old = (days) => ({ created_at: inMinutes(-days * 1440) });
  add([change("page_views", old(181), "id < 3"), change("app_errors", { ...old(31), resolved: true }, "id < 4"), change("app_errors", old(31), "id = 4")], ["admin_purge_old", {}, who]);
}
const paths = [...new Set(DATA.application_files.map((f) => f.path))];
for (const some of [paths, paths.slice(0, 3), [], ["no/existe.pdf"]]) {
  const gone = some.slice(0, 2).map((p) => `'${p}'`);
  const lost = { postgres: `delete from storage.objects where name in (${gone})`, sqlite: `DELETE FROM stored_files WHERE path IN (${gone})` };
  add([], ["forget_documents", { p_paths: some }, SERVER]);
  if (gone.length) add([lost], ["forget_documents", { p_paths: some }, SERVER]);
}
// Cada función, llamada por quien no puede.
for (const name of Object.keys(ACTIONS)) {
  const { args } = cases.flatMap((c) => c.steps).find((s) => s.name === name);
  for (const who of [NOBODY, as(DATA.users[13])]) add([], [name, args, who]);
}

// --- Ejecución ---------------------------------------------------------------------------------------

const VERIFIED = DATA.users.slice(0, 9).map((u) => `'${u.id}'`);
const changesFor = (engine, { before }) => before.map((sql) => withTimes(sql[engine] ?? sql));

/** Las listas de textos se escriben como las de Postgres. */
const pgArguments = (args) => (args.p_paths ? { p_paths: `{${args.p_paths.map((p) => `"${p}"`)}}` } : args);

function runPostgres() {
  const input = cases.map((c) => ({
    before: changesFor("postgres", c),
    steps: c.steps.map(({ name, args, caller }) => ({ name, args: pgArguments(args), server: caller === SERVER, user: caller.userId ?? "", mfa: Boolean(caller.mfa) })),
  }));
  return postgres(`set local timezone = 'UTC'; ${LOAD}
    update ${pgName("users")} set email_confirmed_at = now(), confirmation_sent_at = now() where id in (${VERIFIED});
    ${TRACK}
    create temp table r (n int, res jsonb) on commit drop;
    do $t$
    declare c record; s jsonb; v_sql text; v_res jsonb; v_out jsonb; v_args text; v_state text; v_msg text;
    begin
      for c in select n - 1 as n, e->'before' as before, e->'steps' as steps from jsonb_array_elements(${quote(input)}) with ordinality x(e, n) loop
        v_out := '[]';
        begin
          perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true);
          for v_sql in select * from jsonb_array_elements_text(c.before) loop execute v_sql; end loop;
          delete from tocadas;
          for s in select * from jsonb_array_elements(c.steps) loop
            begin
              perform set_config('request.jwt.claim.sub', s->>'user', true), set_config('request.jwt.claims',
                case when (s->>'server')::boolean then '' else json_build_object('sub', nullif(s->>'user', ''), 'aal', case when (s->>'mfa')::boolean then 'aal2' else 'aal1' end)::text end, true);
              select coalesce(string_agg(format('%I => %L', key, value), ', '), '') into v_args from jsonb_each_text(s->'args');
              if not (s->>'server')::boolean then execute 'set local role ' || case when s->>'user' = '' then 'anon' else 'authenticated' end; end if;
              execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I(%s) x', s->>'name', v_args) into v_res;
            exception when others then
              get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
              v_res := jsonb_build_object('code', v_state, 'message', v_msg);
            end;
            reset role;
            v_out := v_out || jsonb_build_array(v_res);
          end loop;
          v_out := jsonb_build_object('answers', v_out, 'rows', pg_temp.cambios());
          raise exception using errcode = 'ZZ001';
        exception when sqlstate 'ZZ001' then null;
        end;
        insert into r values (c.n, v_out);
      end loop;
    end $t$;
    select json_agg(res order by n) from r;`);
}

const sqlite = {
  async batch(statements) {
    db.exec("SAVEPOINT lote");
    try {
      const results = statements.map(({ sql, params }) => run(sql, params));
      db.exec("RELEASE lote");
      return results;
    } catch (error) {
      db.exec("ROLLBACK TO lote; RELEASE lote");
      throw likeD1(error);
    }
  },
};
async function runSqlite(c) {
  db.exec("BEGIN");
  try {
    for (const sql of changesFor("sqlite", c)) db.exec(sql);
    db.exec("DELETE FROM tocadas");
    const answers = [];
    for (const { name, args, caller } of c.steps) {
      answers.push(await callAction(sqlite, name, args, caller).catch((e) => ({ code: e.code ?? "error", message: e.message })));
    }
    return { answers, rows: touchedRows() };
  } finally {
    db.exec("ROLLBACK");
  }
}

// --- Comparación -------------------------------------------------------------------------------------

const isNew = (id) => !id.includes("-0000-4000-8000-");
/** Quita lo que sale al azar: identificadores nuevos y códigos de certificado. */
const withoutChance = (value) =>
  JSON.stringify(value)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, (id) => (isNew(id) ? "nuevo" : id))
    .replace(/\b(TS|ACME)-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}\b/g, "$1-código");
function rowsOf(rows) {
  const known = rows.map(([table, key, row]) => {
    if (table !== "exam_attempts" || !row || !isNew(key.id)) return [table, key, row];
    // Las preguntas de un intento nuevo salen al azar: solo importa cuántas son y que sean del examen.
    const bank = DATA.exam_questions.filter((q) => q.exam_id === row.exam_id).map((q) => q.id);
    return [table, key, { ...row, question_ids: new Set(row.question_ids.filter((id) => bank.includes(id))).size }];
  });
  return comparableRows(known).map((row) => withoutChance(JSON.parse(row))).sort();
}
/** Postgres puede escribir una fila dos veces y dejarla como estaba; D1 no la toca. Lo que queda es lo mismo. */
const reallyChanged = (rows, before) => rows.filter(([table, key, row]) => !row || before.some((sql) => JSON.stringify(sql).includes(table)) || JSON.stringify(normal(currentRow(table, key))) !== JSON.stringify(normal(row)));
const isError = (answer) => typeof answer?.code === "string" && "message" in answer;
function sameAnswer(name, expected, actual) {
  if (isError(expected) || isError(actual)) return expected.code === actual?.code && (expected.code !== "P0001" || expected.message === actual.message);
  const value = name === "submit_exam_attempt" ? expected : expected[0];
  return withoutChance(normal(value || null)) === withoutChance(normal(actual || null));
}
function summary(answer) {
  if (isError(answer)) return `error: ${answer.message}`;
  if (Array.isArray(answer)) return typeof answer[0] === "string" ? "avisos" : answer[0]?.passed === undefined ? "nada" : `aprobado: ${answer[0].passed}`;
  return typeof answer === "object" ? "hecho" : withoutChance(answer);
}

test("las funciones que escriben responden y guardan lo mismo en D1 y en Postgres", async () => {
  prepareSqlite();
  db.exec(`UPDATE users SET email_verified = 1 WHERE id IN (${VERIFIED})`);
  const expected = runPostgres();
  const differences = [];
  const answers = {};
  for (const [n, c] of cases.entries()) {
    const a = expected[n];
    const b = await runSqlite(c);
    let [x, y] = [rowsOf(a.rows), rowsOf(b.rows)];
    if (JSON.stringify(x) !== JSON.stringify(y)) [x, y] = [a, b].map(({ rows }) => rowsOf(reallyChanged(rows, c.before)));
    c.steps.forEach(({ name }, i) => {
      const counts = (answers[name] ??= {});
      counts[summary(b.answers[i])] = (counts[summary(b.answers[i])] ?? 0) + 1;
    });
    if (c.steps.every((s, i) => sameAnswer(s.name, a.answers[i], b.answers[i])) && JSON.stringify(x) === JSON.stringify(y)) continue;
    const calls = c.steps.map((s) => `${s.name}(${JSON.stringify(s.args).slice(0, 400)}) como ${s.caller === SERVER ? "servidor" : JSON.stringify(s.caller)}`);
    const side = (result, p, q) => `${JSON.stringify(result.answers).slice(0, 600)}\n    ${p.filter((r) => !q.includes(r)).join("\n    ")}`;
    differences.push(`${calls.join("\n")}\n  Postgres: ${side(a, x, y)}\n  D1: ${side(b, y, x)}`);
  }
  if (process.env.DETALLE) {
    console.log(`${cases.length} casos, ${differences.length} distintos.`, JSON.stringify(answers, null, 1));
    console.log(differences.slice(0, Number(process.env.DETALLE)).join("\n\n"));
  }
  assert.deepEqual(differences.slice(0, 10), []);
  // Cada función tiene que haber hecho su trabajo alguna vez, y no solo haber respondido que no.
  const worked = (name) => Object.keys(answers[name]).some((text) => !text.startsWith("error") && text !== '"missing"');
  assert.deepEqual(Object.keys(ACTIONS).filter((name) => !worked(name)), []);
});

test("los formatos de identificación son los mismos", () => {
  const numbers = [
    "123456789", "12345678901", "1234567", "12345", "12345AB", "20123456789", "1234567890123", "12345678K", "123456789012", "ABC123456XYZ", "ABCD123456XY1", "12345678Z",
    "X1234567L", "B1234567J", "12", "abc",
  ];
  const list = ["DO", "BO", "PE", "EC", "PY", "CL", "UY", "AR", "MX", "ES", "CO", "US"].flatMap((country) =>
    ["RNC", "NIT", "CI", "RUC", "RUT", "CUIT", "RFC", "NIF", "OTRO"].flatMap((type) => numbers.map((number) => ({ country, type, number }))));
  const expected = postgres(`select json_agg(public.valid_id_format(e->>'country', e->>'type', e->>'number') order by n)
    from jsonb_array_elements(${quote(list)}) with ordinality x(e, n);`);
  assert.deepEqual(list.filter((x, n) => validId(x.country, x.type, x.number) !== expected[n]), []);
});
