// Las tablas y los permisos funcionan en el motor de D1, no solo en SQLite. No necesita Postgres.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { ACTIONS, callAction } from "../src/lib/d1/acciones.ts";
import { createD1Client } from "../src/lib/d1/cliente.ts";
import { fromBinding } from "../src/lib/d1/conexion.ts";
import { READS, callRead } from "../src/lib/d1/consultas.ts";
import { SERVER, deleteBatch, insertBatch, updateBatch, writeError } from "../src/lib/d1/escritura.ts";
import { RULES, actorParams, rowCheck, rowFilter } from "../src/lib/d1/permisos.ts";
import { DATA, SEATS } from "./d1/datos.mjs";
import { SITE_READS } from "./d1/lecturas.mjs";

let mf;
let db;

before(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-12-31", d1Databases: { DB: "prueba" } }),
  );
  db = await mf.getD1Database("DB");
  // Las tablas, los datos y después los disparadores, como al traer los datos de la base anterior.
  const [tables, ...triggers] = readdirSync("d1/migrations").sort().map((file) => {
    const sql = readFileSync(`d1/migrations/${file}`, "utf8").replace(/^\s*--.*$/gm, "");
    // Un disparador lleva ";" por dentro: termina en "END;".
    return sql.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[\s\S]+?;[ \t]*$/gm).map((s) => db.prepare(s));
  });
  await db.batch(tables);
  const cell = (v) => (typeof v === "boolean" ? Number(v) : v !== null && typeof v === "object" ? JSON.stringify(v) : v);
  const inserts = Object.entries(DATA).flatMap(([table, rows]) =>
    rows.map((row) => {
      const cols = Object.keys(row);
      const values = cols.map((c) => (table === "platform_settings" && c === "value" ? JSON.stringify(row[c]) : cell(row[c])));
      return db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`)}) VALUES (${cols.map(() => "?")})`).bind(...values);
    }),
  );
  await db.batch(inserts);
  for (const list of triggers) await db.batch(list);
});
after(() => mf?.dispose());

const count = async (table, condition, actor) =>
  (await db.prepare(`SELECT count(*) AS n FROM ${table} t WHERE ?1 IS ?1 AND ?2 IS ?2 AND ${condition}`).bind(...actorParams(actor)).first()).n;

test("D1 ejecuta todas las reglas", async () => {
  const actor = { userId: DATA.users[1].id, mfa: true };
  for (const table of Object.keys(RULES)) {
    for (const command of ["select", "update", "delete"]) await count(table, rowFilter(table, command, actor, "t"), actor);
    for (const command of ["insert", "update"]) await count(table, rowCheck(table, command, actor, "t"), actor);
  }
});

test("sin sesión no se ve nada privado y el superadministrador necesita el segundo paso", async () => {
  const nobody = { userId: null, mfa: true };
  for (const table of ["payments", "profiles", "memberships", "applications", "certificates", "exam_questions", "audit_log"]) {
    assert.equal(await count(table, rowFilter(table, "select", nobody, "t"), nobody), 0, table);
  }
  const root = { userId: DATA.users[0].id, mfa: true };
  assert.equal(await count("payments", rowFilter("payments", "select", root, "t"), root), DATA.payments.length);
  const withoutMfa = { ...root, mfa: false };
  assert.equal(await count("audit_log", rowFilter("audit_log", "select", withoutMfa, "t"), withoutMfa), 0);
});

test("una tabla sin reglas, o un nombre raro, queda prohibida", () => {
  const actor = { userId: DATA.users[0].id, mfa: true };
  for (const table of ["users", "contact_codes", "no_existe", "constructor"]) {
    for (const command of ["select", "update", "delete"]) assert.equal(rowFilter(table, command, actor, "t"), "0");
    for (const command of ["insert", "update"]) assert.equal(rowCheck(table, command, actor, "n"), "0");
  }
});

test("una fecha con otro formato se rechaza", async () => {
  const insert = (date) => db.prepare("INSERT INTO tenants (slug, name, created_at) VALUES ('fecha', 'Fecha', ?)").bind(date).run();
  await assert.rejects(insert("2027-01-01 09:30:00+00"), /CHECK/);
  await insert("2027-01-01T09:30:00.000Z");
});

// --- Escritura ---------------------------------------------------------------------------------------

const root = { userId: DATA.users[0].id, mfa: true };
const write = async ({ statements, results }) => {
  const done = await db.batch(statements.map(({ sql, params }) => db.prepare(sql).bind(...params)));
  return results.map((n) => done[n]);
};
const byId = (id) => (row, bind) => `${row}.id = ${bind(id)}`;
/** El error, traducido, de una escritura que tiene que fallar. */
const failure = async (batch) => writeError(await write(batch).then(() => assert.fail("no falló"), (e) => e));
const context = () => db.prepare("SELECT user_id, mfa, enviando_solicitud FROM contexto").first();

test("D1 acepta las escrituras de todas las tablas", async () => {
  for (const table of Object.keys(RULES)) {
    const row = DATA[table][0];
    const where = (r, bind) => Object.keys(row).slice(0, 2).map((c) => `${r}."${c}" IS ${bind(row[c], c)}`).join(" AND ");
    for (const batch of [updateBatch(table, row, where, root), insertBatch(table, [row], root, "ignore"), insertBatch(table, [row], root), deleteBatch(table, where, root)]) {
      // Solo se comprueba que el motor entiende la consulta: no se guarda nada.
      const error = await db
        .batch([...batch.statements.map(({ sql, params }) => db.prepare(sql).bind(...params)), db.prepare("INSERT INTO guardia VALUES (0)")])
        .then(() => assert.fail("tenía que deshacerse"), (e) => writeError(e));
      assert.notEqual(error.code, "XX000", `${table}: ${error.message}`);
    }
  }
});

test("un cambio queda anotado en la auditoría con quien lo hizo", async () => {
  const course = DATA.courses[0];
  const [result] = await write(updateBatch("courses", { title: "Título nuevo" }, byId(course.id), root, { returning: "title" }));
  assert.deepEqual(result.results, [{ title: "Título nuevo" }]);
  const entry = await db.prepare("SELECT actor, action, changes FROM audit_log WHERE entity_id = ? ORDER BY id DESC").bind(course.id).first();
  assert.deepEqual({ ...entry, changes: JSON.parse(entry.changes) }, { actor: root.userId, action: "update", changes: { title: [course.title, "Título nuevo"] } });
});

test("si algo falla no se guarda nada y nadie queda como autor", async () => {
  const nobody = { user_id: null, mfa: 0, enviando_solicitud: null };
  const outsider = { userId: DATA.users[13].id, mfa: true };
  const group = { id: "000000ff-0000-4000-8000-000000000001", tenant_id: DATA.tenants[0].id, name: "Ajeno" };
  assert.equal((await failure(insertBatch("groups", [group], outsider))).code, "42501");
  assert.deepEqual(await context(), nobody);

  const { course_id, tenant_id } = SEATS.fullLicense;
  const free = DATA.users.find((u) => !DATA.enrollments.some((e) => e.user_id === u.id && e.course_id === course_id));
  assert.deepEqual(await failure(insertBatch("enrollments", [{ user_id: free.id, course_id, tenant_id }], SERVER)), {
    code: "P0001", message: "No quedan cupos para este curso en la empresa",
  });
  // La primera fila es válida y la segunda no: no queda ninguna.
  const rows = [{ ...group, name: "Uno" }, { ...group, id: "000000ff-0000-4000-8000-000000000002", tenant_id: "no-existe" }];
  assert.equal((await failure(insertBatch("groups", rows, SERVER))).code, "23503");
  assert.equal(await db.prepare("SELECT count(*) AS n FROM groups WHERE name = 'Uno'").first("n"), 0);
  assert.equal((await failure(insertBatch("tenants", [{ slug: DATA.tenants[0].slug, name: "Repetida" }], root))).code, "23505");
  assert.deepEqual(await context(), nobody);
});

test("dos personas a la vez no se quedan con el mismo cupo", async () => {
  const { course_id, tenant_id } = SEATS.scarceLicense;
  const free = DATA.users.filter((u) => !DATA.enrollments.some((e) => e.user_id === u.id && e.course_id === course_id));
  const tries = await Promise.allSettled(free.map((u) => write(insertBatch("enrollments", [{ user_id: u.id, course_id, tenant_id }], SERVER))));
  assert.equal(tries.filter((t) => t.status === "fulfilled").length, 2);
});

// --- Funciones ---------------------------------------------------------------------------------------

/** La base como la piden las funciones. `pause` se ejecuta antes de cada lote, para colar cambios de otra persona. */
const database = (pause = async () => {}) => ({
  async batch(statements) {
    await pause(statements);
    return (await db.batch(statements.map(({ sql, params }) => db.prepare(sql).bind(...params)))).map((r) => r.results);
  },
});
const SAMPLE = { text: DATA.memberships[0].tenant_id, integer: 1, time: "2026-12-01T00:00:00.000Z" };

test("D1 ejecuta todas las consultas", async () => {
  for (const [name, { args = {} }] of Object.entries(READS)) {
    const given = Object.fromEntries(Object.entries(args).map(([arg, type]) => [arg, SAMPLE[type]]));
    for (const caller of [root, SERVER]) {
      // Negarse es una respuesta válida; que el motor no entienda la consulta, no.
      await callRead(database(), name, given, caller).catch((e) => assert.match(e.code ?? e.message, /^(42501|P0001|22P02)$/, `${name}: ${e.message}`));
    }
  }
});

test("D1 ejecuta las funciones que escriben", async () => {
  const course = DATA.courses.find((c) => !DATA.exams.some((e) => e.course_id === c.id) && DATA.memberships.some((m) => m.tenant_id === c.tenant_id));
  const exam = { id: "000000ff-0000-4000-8000-0000000000e1", course_id: course.id, title: "Prueba", published: true, requires_lessons: false, pass_score: 50, max_attempts: 2 };
  const question = { id: "000000ff-0000-4000-8000-0000000000e2", exam_id: exam.id, prompt: "¿Cuál?", options: ["a", "b"], correct_index: 1 };
  const { tenant_id } = course;
  const student = { userId: DATA.memberships.find((m) => m.tenant_id === tenant_id).user_id, mfa: false };
  await write(updateBatch("tenants", { active: true }, byId(tenant_id), SERVER));
  await write(updateBatch("courses", { published: true, review_status: "approved" }, byId(exam.course_id), SERVER));
  await write(insertBatch("exams", [exam], SERVER));
  await write(insertBatch("exam_questions", [question], SERVER));
  await write(insertBatch("enrollments", [{ user_id: student.userId, course_id: exam.course_id, tenant_id }], SERVER, "ignore"));
  const attempt = await callAction(database(), "start_exam_attempt", { p_exam: exam.id }, student);
  const [result] = await callAction(database(), "submit_exam_attempt", { p_attempt: attempt, p_answers: { [question.id]: 1 } }, student);
  assert.deepEqual([result.score, result.passed], [100, true]);

  const application = DATA.applications[0];
  const calls = {
    complete_order: { p_order: "NINGUNO", p_capture: null, p_currency: "USD", p_amount_cents: 1 }, refund_order: { p_order: "NINGUNO", p_total: 1 },
    confirm_transfer: { p_order: "NINGUNO", p_tenant: tenant_id, p_reference: null, p_actor: null }, void_transfer: { p_order: "NINGUNO", p_tenant: tenant_id, p_actor: null },
    redeem_coupon: { p_coupon: DATA.coupons[0].id },
    join_tenant: { p_tenant: tenant_id }, create_tenant: { p_name: "Motor", p_slug: "motor", p_domain: null, p_admin_email: null },
    set_member_role: { p_tenant: tenant_id, p_email: DATA.users[5].email, p_role: "instructor" }, accept_invitation: { p_tenant: tenant_id },
    import_members: { p_tenant: tenant_id, p_rows: Array.from({ length: 2000 }, (_, n) => ({ email: `motor${n}@ejemplo.com`, group: `G${n % 7}` })) },
    application_problems: { p_application: application.id }, submit_application: { p_application: application.id },
    review_application: { p_application: application.id, p_action: "approve", p_note: null }, confirm_revalidation: { p_application: application.id }, enforce_revalidation: {},
    store_contact_code: { p_application: application.id, p_user: application.user_id, p_hash: "x" }, verify_contact_code: { p_application: application.id, p_code: "1" },
    track_view: { p_tenant: null, p_path: "/", p_referrer: null, p_device: null, p_visitor: null },
    log_error: { p_tenant: null, p_source: null, p_message: "x", p_digest: null, p_path: null, p_stack: null, p_user_agent: null },
    submit_sales_lead: { p_tenant: null, p_name: "Ana", p_company: "Empresa", p_email: "a@b.com" },
    submit_report: { p_tenant: tenant_id, p_type: "course", p_target: exam.course_id, p_reason: "otro", p_details: null }, admin_purge_old: {},
    forget_documents: { p_paths: ["no/existe.pdf"] },
  };
  assert.deepEqual(Object.keys({ start_exam_attempt: 1, submit_exam_attempt: 1, ...calls }).sort(), Object.keys(ACTIONS).sort());
  for (const [name, args] of Object.entries(calls)) {
    const caller = ACTIONS[name].access === "server" ? SERVER : root;
    await callAction(database(), name, args, caller).catch((e) => assert.match(e.code ?? e.message, /^(42501|P0001)$/, `${name}: ${e.message}`));
  }
  assert.equal(await db.prepare("SELECT count(*) AS n FROM invitations WHERE email LIKE 'motor%'").first("n"), 2000);
});

test("un cupón de un solo uso no se canjea dos veces a la vez", async () => {
  const { id } = DATA.coupons[0];
  await write(updateBatch("coupons", { max_uses: 1, uses: 0 }, byId(id), SERVER));
  const answers = await Promise.all([1, 2, 3].map(() => callAction(database(), "redeem_coupon", { p_coupon: id }, SERVER)));
  assert.equal(answers.filter((a) => a === true).length, 1, JSON.stringify(answers));
  assert.equal(await db.prepare("SELECT uses FROM coupons WHERE id = ?").bind(id).first("uses"), 1);
});

test("si otra persona cambia lo leído, la función empieza de nuevo", async () => {
  const email = DATA.users[6].email;
  const args = { p_tenant: DATA.tenants[0].id, p_email: email, p_role: "instructor" };
  let writes = 0;
  // Justo antes de guardar por primera vez, alguien más cambia el nombre que la función ya había leído.
  const meddled = database(async (statements) => {
    if (statements.some(({ sql }) => /^INSERT INTO guardia/.test(sql)) && ++writes === 1) {
      await write(updateBatch("profiles", { first_name: "Recién", last_name: "Cambiado" }, byId(DATA.users[6].id), SERVER));
    }
  });
  await db.prepare("DELETE FROM instructors WHERE user_id = ?").bind(DATA.users[6].id).run();
  await callAction(meddled, "set_member_role", args, root);
  assert.equal(writes, 2);
  const saved = await db.prepare("SELECT display_name FROM instructors WHERE user_id = ? AND tenant_id = ?").bind(DATA.users[6].id, args.p_tenant).first();
  assert.equal(saved.display_name, "Recién Cambiado");
});

// --- Cliente del sitio -------------------------------------------------------------------------------

test("D1 responde todas las lecturas del sitio", async () => {
  for (const caller of [SERVER, root, { userId: DATA.users[4].id, mfa: true }]) {
    const client = createD1Client(fromBinding(db), async () => caller);
    for (const [table, columns] of SITE_READS) {
      const { data, error } = await client.from(table).select(columns).limit(50);
      assert.ok(data || error.code === "42501", `${table}: ${columns}: ${error?.message}`);
    }
  }
});

test("los nombres se ordenan en español y una búsqueda ignora mayúsculas", async () => {
  const client = createD1Client(fromBinding(db), async () => SERVER);
  const tenant_id = DATA.tenants[1].id;
  const names = ["Zapata", "ábaco", "Ñandú", "nube", "Oso"];
  assert.equal((await client.from("groups").insert(names.map((name) => ({ tenant_id, name })))).error, null);
  const { data } = await client.from("groups").select("name").in("name", names).order("name");
  assert.deepEqual(data.map((g) => g.name), ["ábaco", "nube", "Ñandú", "Oso", "Zapata"]);
  assert.equal((await client.from("groups").select("name").ilike("name", "%ÑANDÚ%").single()).data.name, "Ñandú");
});

test("un nombre de tabla o columna raro no llega a la base", async () => {
  const client = createD1Client({ batch: () => assert.fail("llegó a la base") }, async () => SERVER);
  const asks = [
    () => client.from("users; --").select("id"), () => client.from("courses").select("id").eq('id" OR 1=1 --', 1), () => client.from("courses").select("id").order("id desc"),
    () => client.from("courses").select("id, (select 1)"),
  ];
  for (const ask of asks) {
    const failed = await (async () => (await ask()).error)().catch((e) => e);
    assert.equal(failed.code, "PGRST100");
  }
});
