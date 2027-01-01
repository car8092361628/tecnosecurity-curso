// Qué filas cambia cada caso de prueba en las dos bases: unos disparadores apuntan las que toca y después se leen.
import { COLUMN_KINDS } from "../../src/lib/d1/columnas.ts";
import { TABLES, columnsOf, db, installTriggers, primaryKey, quote } from "./bases.mjs";
import { DATA } from "./datos.mjs";

const OLD_TIME = "2026-11-01T00:00:00.000Z";
export const ALL = [...TABLES, "users"];
const keyOfTable = { ...primaryKey, users: ["id"] };
/** Tablas con número propio: cada base pone el suyo. */
const NUMBERED = ["audit_log", "application_events", "page_views", "app_errors", "sales_leads"];
const timesOf = (table) => columnsOf(table).filter((c) => c.type === "timestamptz").map((c) => c.column);

export const pgName = (t) => (t === "users" ? "auth.users" : `public.${t}`);

/** Prepara Postgres, después de LOAD. `pg_temp.cambios()` devuelve las filas tocadas como quedaron. */
export const TRACK = `
    ${TABLES.flatMap((t) => timesOf(t).map((c) => `update ${pgName(t)} set ${c} = '${OLD_TIME}' where ${c} > now() - interval '1 hour';`)).join("\n")}
    update course_licenses l set created_at = l.created_at - (select count(*) from course_licenses o where (o.tenant_id, o.course_id) < (l.tenant_id, l.course_id)) * interval '1 day';
    create temp table tocadas (t text, k jsonb) on commit drop;
    create function pg_temp.tocada() returns trigger language plpgsql security definer as $f$ begin
      if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then return null; end if;
      if tg_op <> 'INSERT' then insert into tocadas select tg_argv[0], jsonb_object_agg(c, to_jsonb(old) -> c) from unnest(tg_argv[1:]) c; end if;
      if tg_op <> 'DELETE' then insert into tocadas select tg_argv[0], jsonb_object_agg(c, to_jsonb(new) -> c) from unnest(tg_argv[1:]) c; end if;
      return null;
    end $f$;
    ${ALL.map((t) => `create trigger aaa_tocada after insert or update or delete on ${pgName(t)} for each row execute function pg_temp.tocada('${t}', ${keyOfTable[t].map((c) => `'${c}'`)});`).join("\n")}
    set local session_replication_role = origin;
    ${NUMBERED.map((t) => `select setval(pg_get_serial_sequence('${t}', 'id'), 1000);`).join("\n")}
    analyze;
    create function pg_temp.cambios() returns jsonb language plpgsql as $f$
    declare t record; v_row jsonb; v_rows jsonb := '[]'; v_tabs jsonb := ${quote(Object.fromEntries(ALL.map((t) => [t, pgName(t)])))};
    begin
      for t in select distinct x.t, x.k from tocadas x loop
        v_row := null;
        execute format('select to_jsonb(t) from %1$s t, jsonb_populate_record(null::%1$s, $1) o where %2$s', v_tabs ->> t.t,
          (select string_agg(format('t.%1$I = o.%1$I', k), ' and ') from jsonb_object_keys(t.k) k)) into v_row using t.k;
        v_rows := v_rows || jsonb_build_array(jsonb_build_array(t.t, t.k, v_row));
      end loop;
      return v_rows;
    end $f$;`;

export function prepareSqlite() {
  const hourAgo = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')";
  for (const t of TABLES) for (const c of timesOf(t)) db.exec(`UPDATE ${t} SET ${c} = '${OLD_TIME}' WHERE ${c} > ${hourAgo}`);
  db.exec(`UPDATE course_licenses AS l SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', l.created_at,
    '-' || (SELECT count(*) FROM course_licenses o WHERE (o.tenant_id, o.course_id) < (l.tenant_id, l.course_id)) || ' days')`);
  installTriggers();
  db.exec("CREATE TEMP TABLE tocadas (t TEXT, k TEXT)");
  for (const t of ALL) {
    for (const [op, sides] of [["INSERT", ["NEW"]], ["UPDATE", ["OLD", "NEW"]], ["DELETE", ["OLD"]]]) {
      const key = (side) => keyOfTable[t].map((c) => `'${c}', ${side}.${c}`);
      const inserts = sides.map((s) => `INSERT INTO tocadas VALUES ('${t}', json_object(${key(s)}));`).join(" ");
      // Escribir lo mismo que ya había no cuenta como cambio.
      const changed = op === "UPDATE" ? `WHEN ${db.prepare("SELECT name FROM pragma_table_info(?)").all(t).map(({ name: c }) => `OLD."${c}" IS NOT NEW."${c}"`).join(" OR ")}` : "";
      db.exec(`CREATE TEMP TRIGGER tocada_${t}_${op} AFTER ${op} ON main.${t} ${changed} BEGIN ${inserts} END`);
    }
  }
}

const decode = (table, row) =>
  Object.fromEntries(Object.entries(row).map(([c, v]) => {
    const kind = v === null ? null : COLUMN_KINDS[table]?.[c];
    return [c, kind === "boolean" ? v === 1 : kind === "json" ? JSON.parse(v) : v];
  }));
const statements = new Map();
export const run = (sql, params) => {
  if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
  return statements.get(sql).all(...params);
};
/** La fila como está ahora, o `null` si no existe. */
export function currentRow(table, key) {
  const [row] = run(`SELECT * FROM ${table} WHERE ${keyOfTable[table].map((c) => `"${c}" = ?`).join(" AND ")}`, keyOfTable[table].map((c) => key[c]));
  return row ? decode(table, row) : null;
}
export const touchedRows = () =>
  run("SELECT DISTINCT t, k FROM tocadas", []).map(({ t, k }) => [t, JSON.parse(k), currentRow(t, JSON.parse(k))]);
/** 1811 es un RAISE. D1 le añade el nombre del error; node:sqlite, no. */
export const likeD1 = (error) => (error.errcode === 1811 ? new Error(`D1_ERROR: ${error.message}: SQLITE_CONSTRAINT`) : error);

const started = Date.now();
/** Mismo formato de hora en las dos bases; las recién puestas cuentan como "ahora". */
export function normal(value) {
  if (Array.isArray(value)) return value.map(normal);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, normal(v)]));
  }
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT/.test(value)) return value;
  const time = new Date(value);
  return Math.abs(time - started) < 3_600_000 ? "ahora" : time.toISOString();
}
export const comparableRows = (rows) =>
  rows
    .map(([t, key, row]) => {
      if (t === "users") return JSON.stringify([t, key, Boolean(row)]);
      const isNew = NUMBERED.includes(t) && key.id > DATA[t].length;
      return JSON.stringify(normal([t, isNew ? "nuevo" : key, row && isNew ? { ...row, id: "nuevo" } : row]));
    })
    .sort();
