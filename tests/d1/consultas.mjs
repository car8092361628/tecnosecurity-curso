// Llama a las funciones de solo lectura en D1 y en Postgres, con cada persona, y compara lo que devuelven.
// Necesita lo mismo que equivalencia.mjs. DETALLE=5 muestra 5 diferencias.
//   node --experimental-strip-types --test tests/d1/consultas.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { READS, callRead } from "../../src/lib/d1/consultas.ts";
import { SERVER } from "../../src/lib/d1/escritura.ts";
import { DATA, chance, pick } from "./datos.mjs";

// --- Más datos: horas repartidas, cursos terminados, ventas y visitas --------------------------------
const START = Date.now();
const hoursAgo = (hours) => new Date(START - hours * 3_600_000).toISOString();
const spread = (table, column, days) => DATA[table].forEach((row, n) => (row[column] = hoursAgo((days * 24 * (n + 0.37)) / DATA[table].length)));
const fill = (table, columns) => DATA[table].forEach((row) => Object.assign(row, columns(row)));

const taught = DATA.courses.filter((c) => c.instructor_id && DATA.lessons.some((l) => l.course_id === c.id));
for (const e of DATA.enrollments.filter(() => chance(0.5))) {
  for (const l of DATA.lessons.filter((x) => x.course_id === e.course_id)) {
    if (!DATA.progress.some((p) => p.user_id === e.user_id && p.lesson_id === l.id)) DATA.progress.push({ user_id: e.user_id, lesson_id: l.id });
  }
}
DATA.certificates = DATA.certificates.filter((_, n) => n % 2);
fill("certificates", () => ({ revoked: chance(0.3) }));
fill("exam_attempts", () => ({ score: pick([null, 40, 90]), passed: chance(0.4), submitted_at: null }));
DATA.exam_attempts.forEach((a, n) => {
  if (n % 3) a.submitted_at = hoursAgo(n * 30);
  // Casi siempre, el examen de un curso en el que la persona está inscrita y del que es miembro.
  const mine = DATA.exams.filter((x) => DATA.exam_questions.some((q) => q.exam_id === x.id)).flatMap((x) =>
    DATA.enrollments.filter((e) => e.course_id === x.course_id && DATA.memberships.some((m) => m.user_id === e.user_id && m.tenant_id === e.tenant_id))
      .map((e) => ({ exam_id: x.id, user_id: e.user_id })));
  if (chance(0.9)) Object.assign(a, pick(mine));
  const asked = DATA.exam_questions.filter((q) => q.exam_id === a.exam_id).map((q) => q.id).reverse();
  a.question_ids = n % 4 ? asked : null;
});
fill("exam_questions", () => ({ position: pick([1, 2, 3]) }));
DATA.exam_questions.forEach((q, n) => (q.created_at = hoursAgo(1000 - n)));
fill("lessons", () => ({ live_at: null, due_at: null }));
DATA.lessons.forEach((l, n) => {
  if (n % 3 === 0) Object.assign(l, { kind: "en_vivo", live_at: hoursAgo(n * 5 - 100) });
  if (l.kind === "tarea") l.due_at = hoursAgo(n * 5 - 99);
});
DATA.invitations.forEach((i, n) => Object.assign(i, { email: n < 7 ? DATA.users[n + 1].email : i.email, claimed_at: n === 3 ? hoursAgo(1) : null }));
fill("academic_records", () => ({ verified: chance(0.7), expires_on: pick([null, null, "2020-01-01", "2090-01-01"]), kind: pick(["degree", "certification"]) }));
fill("applications", () => ({ reviewed_at: null, approved_at: null, last_revalidated_at: null }));
DATA.applications.forEach((a, n) => {
  a.updated_at = hoursAgo(n * 24 * 12);
  if (n % 2) a.reviewed_at = hoursAgo(n * 24 * 11);
  if (a.status === "approved") a.approved_at = hoursAgo(n * 24 * 13);
});
DATA.application_files.forEach((f, n) => (f.created_at = hoursAgo(5000 + n)));
fill("payments", () => ({ instructor_cents: 700 }));
for (let n = 0; n < 200; n++) {
  const course = taught[n % 5];
  DATA.payments.push({
    ...DATA.payments[0], id: `000000aa-0000-4000-8000-${String(n).padStart(12, "0")}`, provider_order_id: `V${n}`, course_id: course.id, tenant_id: course.tenant_id,
    instructor_id: course.instructor_id, status: n % 5 < 2 ? pick(["completed", "refunded"]) : "completed", instructor_cents: 100 + n,
  });
}
for (const u of DATA.users) {
  if (!DATA.reviews.some((r) => r.user_id === u.id && r.course_id === taught[0].id)) DATA.reviews.push({ user_id: u.id, course_id: taught[0].id, rating: 1 });
}
DATA.page_views = Array.from({ length: 300 }, (_, n) => ({
  id: n + 1, tenant_id: chance(0.1) ? null : pick(DATA.tenants).id, path: `/p${n % 20}`, referrer: pick([null, "google.com", "bing.com"]), device: pick(["movil", "computadora"]),
  visitor: pick([null, `v${n % 40}`]),
}));
DATA.app_errors = Array.from({ length: 40 }, (_, n) => ({ ...DATA.app_errors[0], id: n + 1, resolved: chance(0.5) }));
for (const [table, column, days] of [
  ["users", "created_at", 60], ["enrollments", "created_at", 60], ["progress", "completed_at", 50], ["certificates", "created_at", 60], ["page_views", "created_at", 40],
  ["app_errors", "created_at", 5], ["memberships", "created_at", 90], ["invitations", "created_at", 9],
]) spread(table, column, days);
DATA.profiles.pop();

const { LOAD, columnsOf, db, postgres, quote } = await import("./bases.mjs");

// Una de cada tres personas confirmó su correo.
const VERIFIED = DATA.users.filter((_, n) => n % 3 === 0).map((u) => `'${u.id}'`).join(", ");
db.exec(`UPDATE users SET email_verified = 1 WHERE id IN (${VERIFIED})`);

// --- Casos -------------------------------------------------------------------------------------------
const people = [{ userId: null, mfa: false }, ...DATA.users.flatMap((u) => [{ userId: u.id, mfa: true }, { userId: u.id, mfa: false }])];
const ids = (table) => DATA[table].map((row) => row.id);
const nobody = "00000000-0000-4000-8000-00000000dead";
const tenants = [...ids("tenants"), nobody].map((p_tenant) => ({ p_tenant }));
const courses = [...ids("courses"), nobody].map((p_course) => ({ p_course }));
const codes = DATA.certificates.flatMap((c, n) => [
  { p_code: n % 2 ? c.code : ` ${c.code.toLowerCase()} `, p_tenant: c.tenant_id }, { p_code: c.code, p_tenant: pick(DATA.tenants).id },
]);
const ARGUMENTS = {
  tenant_course_ids: tenants, course_stats: tenants, course_syllabus: courses, is_enrolled: courses, can_edit_course: courses,
  my_calendar: [{ p_from: hoursAgo(100), p_to: hoursAgo(-50) }, { p_from: hoursAgo(20), p_to: hoursAgo(20) }, { p_from: hoursAgo(1000), p_to: hoursAgo(-1000) }],
  exam_attempt_questions: ids("exam_attempts").map((p_attempt) => ({ p_attempt })),
  verify_certificate: codes, certificate_issuer: codes, pending_certificates: tenants, public_academic_records: ids("users").map((p_user) => ({ p_user })),
  instructor_balances: tenants, tenant_members: tenants, tenant_private: [{}, ...tenants], license_usage: tenants, tenant_report: tenants, course_gradebook: courses,
  admin_daily: [{}, { p_days: 1 }, { p_days: 0 }, { p_days: 60 }], admin_traffic: [{}, { p_days: 30, p_tenant: null }, { p_days: 30, ...tenants[0] }, { p_days: 1 }],
  admin_users: [{}, { p_search: "", p_limit: 5 }, { p_search: "PERSONA1" }, { p_search: "nombre2 pr" }, { p_search: "nadie" }, { p_limit: 0 }],
  setting_bool: [{ p_key: "modo_prueba" }, { p_key: "no_existe" }],
  expired_documents: [{ p_open_days: 90, p_approved_days: 200 }, { p_open_days: 1, p_approved_days: 1 }, { p_open_days: 90, p_approved_days: 200, p_limit: 0 }],
};
const cases = Object.keys(READS).flatMap((name) =>
  [...people, SERVER].flatMap((caller, who) =>
    (ARGUMENTS[name] ?? [{}])
      // Las que reciben un curso o un intento son muchas: cada persona prueba una de cada tres.
      .filter((_, n, all) => all.length < 15 || (n + who) % 3 === 0)
      .map((args) => ({ name, args, caller })),
  ),
);

for (const a of DATA.exam_attempts) cases.push({ name: "exam_attempt_questions", args: { p_attempt: a.id }, caller: { userId: a.user_id, mfa: false } });

function runPostgres() {
  const input = cases.map(({ name, args, caller }) => ({ name, args, server: caller === SERVER, user: caller.userId ?? "", mfa: Boolean(caller.mfa) }));
  return postgres(`set local timezone = 'UTC'; ${LOAD}
    update auth.users set email_confirmed_at = now(), confirmation_sent_at = now() where id in (${VERIFIED});
    create temp table r (n int, res jsonb) on commit drop;
    do $t$
    declare c record; v_res jsonb; v_args text; v_state text; v_msg text;
    begin
      for c in select n - 1 as n, e->>'name' as name, e->'args' as args, (e->>'server')::boolean as server, e->>'user' as uid, (e->>'mfa')::boolean as mfa
          from jsonb_array_elements(${quote(input)}) with ordinality x(e, n) loop
        begin
          perform set_config('request.jwt.claim.sub', c.uid, true), set_config('request.jwt.claims',
            case when c.server then '' else json_build_object('sub', nullif(c.uid, ''), 'aal', case when c.mfa then 'aal2' else 'aal1' end)::text end, true);
          select coalesce(string_agg(format('%I => %L', key, value), ', '), '') into v_args from jsonb_each_text(c.args);
          if not c.server then execute 'set local role ' || case when c.uid = '' then 'anon' else 'authenticated' end; end if;
          execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I(%s) x', c.name, v_args) into v_res;
        exception when others then
          get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
          v_res := jsonb_build_object('code', v_state, 'message', v_msg);
        end;
        reset role;
        insert into r values (c.n, v_res);
      end loop;
    end $t$;
    select json_agg(res order by n) from r;`);
}

const sqlite = {
  async batch(statements) {
    return statements.map(({ sql, params }) => db.prepare(sql).all(...params));
  },
};
// Lo que tiene orden: la lista entera, o las columnas por las que se ordena (con empates, el resto puede variar).
const WHOLE = ["admin_daily", "exam_attempt_questions", "tenant_report", "course_gradebook", "pending_certificates"];
const ORDERED = {
  my_calendar: ["at"], my_invitations: ["invited_at"], tenant_members: ["role", "created_at"], admin_users: ["created_at"],
  instructor_quality: ["flagged", "rating_avg", "display_name"], public_academic_records: ["kind", "year"],
};
function normal(value) {
  if (Array.isArray(value)) return value.map(normal);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, normal(v)]));
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) ? new Date(value).toISOString() : value;
}
const sorted = (list) => list.map((x) => JSON.stringify(x)).sort();
function comparable(name, result) {
  const value = normal(result);
  if (name === "admin_traffic" && value.courses) {
    // Solo salen 10 cursos: entre los empatados en el último puesto puede salir cualquiera.
    const last = value.courses.at(-1)?.enrollments;
    const clear = sorted(value.courses.filter((c) => c.enrollments > last));
    return { ...Object.fromEntries(Object.entries(value).map(([k, list]) => [k, sorted(list)])), courses: clear, order: value.courses.map((c) => c.enrollments) };
  }
  if (!Array.isArray(value) || WHOLE.includes(name)) return value;
  return { rows: sorted(value), order: (ORDERED[name] ?? []).map((c) => value.map((row) => row[c])) };
}

test("las consultas devuelven lo mismo en D1 y en Postgres", async () => {
  assert.ok(columnsOf("page_views").length);
  const expected = runPostgres();
  const differences = [];
  const answered = {};
  for (const [n, { name, args, caller }] of cases.entries()) {
    const wanted = expected[n];
    const a = wanted.code ? wanted : READS[name].scalar ? wanted[0] : wanted;
    const b = await callRead(sqlite, name, args, caller).catch((e) => ({ code: e.code ?? "error", message: e.message }));
    const same = a?.code || b?.code ? a?.code === b?.code : JSON.stringify(comparable(name, a)) === JSON.stringify(comparable(name, b));
    if (!same) differences.push(`${name}(${JSON.stringify(args)}) como ${caller === SERVER ? "servidor" : JSON.stringify(caller)}\n  Postgres: ${JSON.stringify(a)?.slice(0, 700)}\n  D1: ${JSON.stringify(b)?.slice(0, 700)}`);
    else if (!a?.code && (READS[name].scalar ? a : a.length)) answered[name] = (answered[name] ?? 0) + 1;
  }
  if (process.env.DETALLE) {
    console.log(`${cases.length} llamadas, ${differences.length} distintas. Con datos:`, JSON.stringify(answered));
    console.log(differences.slice(0, Number(process.env.DETALLE)).join("\n\n"));
  }
  assert.deepEqual(differences.slice(0, 10), []);
  // Si una función nunca devolvió nada, la comparación no probó nada.
  assert.deepEqual(Object.keys(READS).filter((name) => !answered[name]), []);
});
