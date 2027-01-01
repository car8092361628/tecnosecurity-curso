// Las tablas y los permisos funcionan en el motor de D1, no solo en SQLite. No necesita Postgres.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { SERVER, deleteBatch, insertBatch, updateBatch, writeError } from "../src/lib/d1/escritura.ts";
import { RULES, actorParams, rowCheck, rowFilter } from "../src/lib/d1/permisos.ts";
import { DATA, SEATS } from "./d1/datos.mjs";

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
