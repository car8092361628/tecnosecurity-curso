// Las dos bases con los mismos datos ficticios: Postgres (local) y SQLite, el motor de D1.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DATA, FILES } from "./datos.mjs";

const host = process.env.PGHOST ?? "localhost";
if (!["localhost", "127.0.0.1"].includes(host) && !host.startsWith("/")) throw new Error("Esta prueba solo se ejecuta contra un Postgres local");

// Las pruebas guardan primero en Postgres y después en D1. Si en medio cambia el día (UTC), las fechas de "hoy" salen distintas
// sin que nada falle: cerca de la medianoche se espera a que empiece el día nuevo.
const DAY = 86_400_000;
export const waitForNewDay = (now, margin = 5 * 60_000) => {
  const left = DAY - (now % DAY);
  return left <= margin ? left + 1000 : 0;
};
await new Promise((done) => setTimeout(done, waitForNewDay(Date.now())));

export const quote = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'`;
/** Ejecuta un SQL que termina en una consulta con una sola celda JSON. */
export function postgres(sql) {
  const out = execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], { input: `begin;\n${sql}\nrollback;`, encoding: "utf8", maxBuffer: 1 << 28 });
  return JSON.parse(out.trim().split("\n").at(-1));
}

export const PG_COLUMNS = postgres(`
  select json_agg(json_build_object('table', table_name, 'column', column_name, 'type', udt_name, 'nullable', is_nullable = 'YES', 'identity', is_identity = 'YES')
    order by table_name, ordinal_position)
  from information_schema.columns where table_schema = 'public';`);
export const TABLES = [...new Set(PG_COLUMNS.map((c) => c.table))];
export const columnsOf = (table) => PG_COLUMNS.filter((c) => c.table === table);

export const db = new DatabaseSync(":memory:");
// Los datos entran antes que los disparadores, como al traerlos de la base anterior.
const [tables, ...triggers] = readdirSync("d1/migrations").sort().map((file) => readFileSync(`d1/migrations/${file}`, "utf8"));
db.exec(tables);

export const toSqlite = (value) => (typeof value === "boolean" ? Number(value) : value !== null && typeof value === "object" ? JSON.stringify(value) : value);
// platform_settings.value es JSON: un `true` suelto también se guarda como texto.
export const cell = (table, column, value) =>
  columnsOf(table).find((c) => c.column === column)?.type === "jsonb" && value !== null ? JSON.stringify(value) : toSqlite(value);

db.exec("PRAGMA foreign_keys = ON");
for (const [table, rows] of Object.entries(DATA)) {
  for (const row of rows) {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`)}) VALUES (${cols.map(() => "?")})`).run(...cols.map((c) => cell(table, c, row[c])));
  }
}

for (const f of FILES) db.prepare("INSERT INTO stored_files (bucket, path, created_at) VALUES (?, ?, ?)").run(f.bucket, f.path, f.created_at);

export const installTriggers = () => triggers.forEach((sql) => db.exec(sql));

// Sin disparadores ni claves foráneas: así entran tal cual.
export const LOAD = `
  set local session_replication_role = replica;
  set local jit = off;
  truncate ${TABLES.join(", ")}, auth.users cascade;
  truncate storage.objects;
  insert into storage.objects (bucket_id, name, created_at) select e->>'bucket', e->>'path', (e->>'created_at')::timestamptz from jsonb_array_elements(${quote(FILES)}) e;
  ${Object.entries(DATA)
    .map(([table, rows]) => {
      const name = table === "users" ? "auth.users" : `public.${table}`;
      const cols = Object.keys(rows[0]).map((c) => `"${c}"`);
      return `insert into ${name} (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::${name}, ${quote(rows)});`;
    })
    .join("\n")}`;

export const primaryKey = Object.fromEntries(
  TABLES.map((table) => [table, db.prepare(`SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk`).all(table).map((c) => c.name)]),
);
export const keyOf = (table, row) => primaryKey[table].map((c) => String(row[c])).join("|");
