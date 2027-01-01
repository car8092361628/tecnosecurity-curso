// Las tablas y los permisos funcionan en el motor de D1, no solo en SQLite. No necesita Postgres.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { RULES, actorParams, rowCheck, rowFilter } from "../src/lib/d1/permisos.ts";
import { DATA } from "./d1/datos.mjs";

let mf;
let db;

before(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-12-31", d1Databases: { DB: "prueba" } }),
  );
  db = await mf.getD1Database("DB");
  for (const file of readdirSync("d1/migrations").sort()) {
    const sql = readFileSync(`d1/migrations/${file}`, "utf8").replace(/^--.*$/gm, "");
    await db.batch(sql.split(/;\s*$/m).filter((s) => s.trim()).map((s) => db.prepare(s)));
  }
  const cell = (v) => (typeof v === "boolean" ? Number(v) : v !== null && typeof v === "object" ? JSON.stringify(v) : v);
  const inserts = Object.entries(DATA).flatMap(([table, rows]) =>
    rows.map((row) => {
      const cols = Object.keys(row);
      const values = cols.map((c) => (table === "platform_settings" && c === "value" ? JSON.stringify(row[c]) : cell(row[c])));
      return db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`)}) VALUES (${cols.map(() => "?")})`).bind(...values);
    }),
  );
  await db.batch(inserts);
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
    for (const command of ["select", "update", "delete"]) assert.equal(rowFilter(table, command, actor), "0");
    for (const command of ["insert", "update"]) assert.equal(rowCheck(table, command, actor, "n"), "0");
  }
});

test("una fecha con otro formato se rechaza", async () => {
  const insert = (date) => db.prepare("INSERT INTO tenants (slug, name, created_at) VALUES ('fecha', 'Fecha', ?)").bind(date).run();
  await assert.rejects(insert("2027-01-01 09:30:00+00"), /CHECK/);
  await insert("2027-01-01T09:30:00.000Z");
});
