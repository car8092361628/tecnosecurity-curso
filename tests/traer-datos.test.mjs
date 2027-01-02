// La copia de Supabase a Cloudflare, con datos ficticios y las API imitadas: SQLite hace de D1.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { copy } from "../d1/traer-datos.mjs";
import { DATA } from "./d1/datos.mjs";

const dir = new URL("../d1/migrations/", import.meta.url);
const [tables, ...rest] = readdirSync(dir).sort().map((f) => readFileSync(new URL(f, dir), "utf8"));
const SPECIAL = ["users", "stored_files"];
const HASH = "$2a$10$abcdefghijklmnopqrstuuCgVJ0fXqL5zYwC6pV3K1mQ2nR4sT5uV";
const LOGO = "https://exrkjkyxlieqqnizvuyl.supabase.co/storage/v1/object/public/tenant-logos/empresa/logo.png?v=2";

/** Los datos ficticios con la forma en que los entrega Postgres. */
function source() {
  const db = new DatabaseSync(":memory:");
  db.exec(tables);
  const put = (v) => (typeof v === "boolean" ? Number(v) : v !== null && typeof v === "object" ? JSON.stringify(v) : v);
  for (const [t, list] of Object.entries(DATA))
    for (const row of list) {
      const names = Object.keys(row);
      db.prepare(`INSERT INTO ${t} (${names.map((c) => `"${c}"`)}) VALUES (${names.map(() => "?")})`).run(...names.map((c) => (t === "platform_settings" && c === "value" ? JSON.stringify(row[c]) : put(row[c]))));
    }
  const columns = [];
  const snapshot = { tables: {}, users: [], identities: [], files: [] };
  for (const { name, sql } of db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (SPECIAL.includes(name)) continue;
    const types = Object.fromEntries(db.prepare("SELECT name FROM pragma_table_info(?)").all(name).map(({ name: c }) => {
      const has = (pattern) => sql.includes(pattern);
      const type = has(`json_valid(${c})`) ? "jsonb" : has(`${c} IN (0, 1)`) ? "bool" : has(`strftime('%Y-%m-%dT%H:%M:%fZ', ${c})`) ? "timestamptz" : "text";
      columns.push({ table: name, column: c, type });
      return [c, type];
    }));
    const back = (type, v) => (v === null ? null : type === "jsonb" ? JSON.parse(v) : type === "bool" ? v === 1 : type === "timestamptz" ? v.replace("Z", "456+00:00") : v);
    snapshot.tables[name] = db.prepare(`SELECT * FROM "${name}"`).all().map((row) => Object.fromEntries(Object.entries(row).map(([c, v]) => [c, back(types[c], v)])));
  }
  const at = "2026-12-01T06:00:00.123456-04:00";
  snapshot.users = DATA.users.map((u, n) => ({
    id: u.id, email: u.email, password: n === 1 ? "" : HASH, created_at: at, updated_at: at, last_sign_in_at: n ? at : null, email_verified: n !== 2,
    first_name: n === 1 ? "" : "Ana; O'Neill", last_name: n === 1 ? "" : "Peña", company_name: "", signup_tenant: null, full_name: "Nombre de Google", unsupported: false,
  }));
  snapshot.identities = [{ id: "g-1", user_id: DATA.users[1].id, provider: "google", provider_id: "1234567890", created_at: at, updated_at: at }];
  snapshot.files = [
    { bucket: "tenant-logos", path: "empresa/logo.png", size: 4, type: "image/png", owner_id: DATA.users[0].id, created_at: at },
    { bucket: "application-files", path: "persona/mi título.pdf", size: 3, type: "application/pdf", owner_id: null, created_at: at },
  ];
  snapshot.tables.tenants[0].logo_url = LOGO;
  return { columns, snapshot };
}

function world({ columns, snapshot }) {
  const db = new DatabaseSync(":memory:");
  db.exec([tables, ...rest].join("\n"));
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE d1_migrations (id INTEGER)");
  const objects = new Map();
  const log = [];
  const state = { reads: [], spoil: false, secrets: ["AUTH_SECRET"] };
  const reply = (body, status = 200) => new Response(body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body), { status });
  const fetch = async (url, { method = "GET", headers, body } = {}) => {
    const { host, pathname } = new URL(url);
    if (host === "api.supabase.com") {
      assert.equal(headers.Authorization, "Bearer supa");
      if (pathname.endsWith("/api-keys")) return reply([{ type: "publishable", name: "a", api_key: "no" }, { type: "secret", name: "b", api_key: "si" }]);
      assert.ok(pathname.endsWith("/database/query/read-only"), "en Supabase solo se lee");
      const { query } = JSON.parse(body);
      state.reads.push(query);
      return reply([{ r: query.includes("information_schema") ? columns : snapshot }]);
    }
    if (host.endsWith("supabase.co")) {
      assert.equal(method, "GET");
      assert.equal(headers.apikey, "si");
      return reply(pathname.includes("logo.png") ? "logo" : "pdf");
    }
    assert.equal(host, "api.cloudflare.com");
    assert.equal(headers.Authorization, "Bearer nube");
    if (pathname.endsWith("/accounts")) return reply({ result: [{ id: "cuenta" }] });
    if (pathname.endsWith("/workers/scripts/tecnosecurity-curso/secrets")) return reply({ result: state.secrets.map((name) => ({ name, type: "secret_text" })) });
    const [, key] = pathname.split("/objects/");
    if (key) {
      if (method === "PUT") objects.set(decodeURIComponent(key), { body: Buffer.from(body), type: headers["Content-Type"] });
      return reply(new Uint8Array(objects.get(decodeURIComponent(key)).body));
    }
    const { sql } = JSON.parse(body);
    if (/^SELECT/.test(sql)) return reply({ result: [{ results: db.prepare(sql).all() }] });
    db.exec("BEGIN");
    try {
      db.exec(sql);
      if (state.spoil) db.prepare("UPDATE courses SET title = 'otro' WHERE id = ?").run(DATA.courses[0].id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      return reply({ errors: [{ message: `${error.message} valor privado` }] }, 400);
    }
    return reply({ result: [] });
  };
  const run = (replace = false) => copy({ supabaseToken: "supa", cloudflareToken: "nube", replace, fetch, log: (line) => log.push(line) });
  return { db, objects, log, state, run };
}
const triggers = (db) => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all();

test("copia tablas, cuentas y archivos, y deja las reglas de la base como estaban", async () => {
  const from = source();
  const w = world(from);
  const before = triggers(w.db);
  await w.run();
  for (const [table, list] of Object.entries(from.snapshot.tables)) assert.equal(w.db.prepare(`SELECT count(*) AS n FROM "${table}"`).get().n, list.length, table);
  assert.deepEqual(triggers(w.db), before);
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM contexto WHERE id = 1").get().n, 1, "los permisos necesitan esta fila");
  assert.deepEqual(w.db.prepare("PRAGMA foreign_key_check").all(), []);

  const user = (n) => ({ ...w.db.prepare("SELECT name, first_name, email_verified, last_sign_in_at, created_at FROM users WHERE id = ?").get(DATA.users[n].id) });
  assert.deepEqual(user(0), { name: "Ana; O'Neill Peña", first_name: "Ana; O'Neill", email_verified: 1, last_sign_in_at: null, created_at: "2026-12-01T10:00:00.123Z" });
  assert.equal(user(1).name, "Nombre de Google");
  assert.equal(user(2).email_verified, 0);
  const accounts = (n) => w.db.prepare("SELECT provider_id, account_id, password FROM accounts WHERE user_id = ?").all(DATA.users[n].id).map((r) => ({ ...r }));
  assert.deepEqual(accounts(0), [{ provider_id: "credential", account_id: DATA.users[0].id, password: HASH }]);
  assert.deepEqual(accounts(1), [{ provider_id: "google", account_id: "1234567890", password: null }]);

  assert.equal(w.db.prepare("SELECT logo_url FROM tenants WHERE id = ?").get(from.snapshot.tables.tenants[0].id).logo_url, "/logos/empresa/logo.png");
  assert.deepEqual([...w.objects].map(([key, o]) => [key, o.type, String(o.body)]), [
    ["tenant-logos/empresa/logo.png", "image/png", "logo"],
    ["application-files/persona/mi título.pdf", "application/pdf", "pdf"],
  ]);
  assert.equal(w.state.reads.length, 2);
});

test("no borra una copia con cuentas salvo que se pida, y al repetir queda igual", async () => {
  const w = world(source());
  await w.run();
  await assert.rejects(w.run(), /ya tiene cuentas/);
  w.db.exec("UPDATE tenants SET name = 'Cambiado en la copia'");
  await w.run(true);
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM tenants WHERE name = 'Cambiado en la copia'").get().n, 0);
});

test("si una fila no cumple las reglas, la base queda como estaba y el error no muestra datos", async () => {
  const from = source();
  const w = world(from);
  const before = triggers(w.db);
  from.snapshot.tables.reviews[0].rating = 9;
  await assert.rejects(w.run(), { message: "Guardar en D1: respuesta 400 (CHECK constraint failed: reviews_rating_check)" });
  assert.equal(w.db.prepare("SELECT count(*) AS n FROM users").get().n, 0);
  assert.deepEqual(triggers(w.db), before);
});

test("se detiene si algo no quedó igual o si no sabe pasar una cuenta", async () => {
  const w = world(source());
  w.state.spoil = true;
  await assert.rejects(w.run(), { message: "No quedaron iguales: audit_log, courses" });

  for (const [change, message] of [
    [(s) => (s.snapshot.users[0].unsupported = true), /falta decidir/],
    [(s) => (s.snapshot.identities[0].provider = "apple"), /distinta de contraseña o Google/],
    [(s) => (s.snapshot.users[0].password = "$argon2id$x"), /formato desconocido/],
    [(s) => s.columns.push({ table: "courses", column: "nueva", type: "text" }), /courses: las columnas/],
    [(s) => s.columns.push({ table: "nueva", column: "id", type: "text" }), /no son las mismas/],
  ]) {
    const from = source();
    change(from);
    const other = world(from);
    await assert.rejects(other.run(), message);
    assert.equal(other.objects.size, 0);
  }
});

test("con el sitio definitivo ya publicado no copia nada, ni marcando la casilla", async () => {
  const w = world(source());
  await w.run();
  w.state.secrets.push("CRON_SECRET");
  const reads = w.state.reads.length;
  await assert.rejects(w.run(true), /borraría sus datos/);
  assert.equal(w.state.reads.length, reads);
});

test("el registro público no muestra datos", async () => {
  const w = world(source());
  await w.run();
  const text = w.log.join("\n");
  assert.doesNotMatch(text, /@|\$2a|ejemplo|\d/);
  assert.match(text, /Tablas iguales al original: .*accounts.*courses.*users/);
});
