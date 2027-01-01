// Compara la base de D1 con la de Postgres: mismas tablas, mismas validaciones y mismos permisos por fila.
//
// Necesita un Postgres local con supabase/*.sql aplicados (lo prepara el CI; ver README) y las variables PG*.
// Todo ocurre dentro de una transacción que se deshace: no deja nada escrito.
//   node --experimental-strip-types --test tests/d1/equivalencia.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { RULES, actorParams, hiddenColumns, rowCheck, rowFilter } from "../../src/lib/d1/permisos.ts";
import { DATA, chance, pick } from "./datos.mjs";

const host = process.env.PGHOST ?? "localhost";
if (!["localhost", "127.0.0.1"].includes(host) && !host.startsWith("/")) throw new Error("Esta prueba solo se ejecuta contra un Postgres local");

const quote = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'`;
/** Ejecuta un SQL que termina en una consulta con una sola celda JSON. */
function postgres(sql) {
  const out = execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], { input: `begin;\n${sql}\nrollback;`, encoding: "utf8", maxBuffer: 1 << 28 });
  return JSON.parse(out.trim().split("\n").at(-1));
}

const PG_COLUMNS = postgres(`
  select json_agg(json_build_object('table', table_name, 'column', column_name, 'type', udt_name, 'nullable', is_nullable = 'YES', 'identity', is_identity = 'YES')
    order by table_name, ordinal_position)
  from information_schema.columns where table_schema = 'public';`);
const TABLES = [...new Set(PG_COLUMNS.map((c) => c.table))];
const columnsOf = (table) => PG_COLUMNS.filter((c) => c.table === table);

const db = new DatabaseSync(":memory:");
for (const file of readdirSync("d1/migrations").sort()) db.exec(readFileSync(`d1/migrations/${file}`, "utf8"));

const toSqlite = (value) => (typeof value === "boolean" ? Number(value) : value !== null && typeof value === "object" ? JSON.stringify(value) : value);
// platform_settings.value es JSON: un `true` suelto también se guarda como texto.
const cell = (table, column, value) =>
  columnsOf(table).find((c) => c.column === column)?.type === "jsonb" && value !== null ? JSON.stringify(value) : toSqlite(value);

db.exec("PRAGMA foreign_keys = ON");
for (const [table, rows] of Object.entries(DATA)) {
  for (const row of rows) {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`)}) VALUES (${cols.map(() => "?")})`).run(...cols.map((c) => cell(table, c, row[c])));
  }
}

// Sin disparadores ni claves foráneas: aquí solo se miran permisos y validaciones.
const LOAD = `
  set local session_replication_role = replica;
  set local jit = off;
  truncate ${TABLES.join(", ")}, auth.users cascade;
  ${Object.entries(DATA)
    .map(([table, rows]) => {
      const name = table === "users" ? "auth.users" : `public.${table}`;
      const cols = Object.keys(rows[0]).map((c) => `"${c}"`);
      return `insert into ${name} (${cols}) overriding system value select ${cols} from jsonb_populate_recordset(null::${name}, ${quote(rows)});`;
    })
    .join("\n")}`;

const primaryKey = Object.fromEntries(
  TABLES.map((table) => [table, db.prepare(`SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk`).all(table).map((c) => c.name)]),
);
const keyOf = (table, row) => primaryKey[table].map((c) => String(row[c])).join("|");

test("D1 tiene las mismas tablas y columnas", () => {
  const types = { bool: "INTEGER", int4: "INTEGER", int8: "INTEGER" };
  for (const table of TABLES) {
    const expected = columnsOf(table).map((c) => [c.column, types[c.type] ?? "TEXT", c.nullable]);
    const actual = db.prepare(`SELECT name, type, "notnull", pk FROM pragma_table_info(?)`).all(table).map((c) => [c.name, c.type, !c.notnull && !c.pk]);
    assert.deepEqual(actual, expected, table);
  }
  const extra = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  assert.deepEqual(extra.filter((t) => !TABLES.includes(t)), ["users"]);
});

test("D1 acepta y rechaza los mismos valores", () => {
  const text = [
    null, "", "a", "ab", "AB", "ABC", "A1-B_2", "abc", "a b c", "abc-def", "x".repeat(40), "x".repeat(81), "x".repeat(121), "x".repeat(201), "x".repeat(601),
    "x".repeat(2001), "x".repeat(5001), "x".repeat(20001), "ñandú", "12345678", "0123456789", "#a1B2c3", "#a1b2cg", "http://a.b", "https://a.b/c", "ftp://a", "a@b.co", "A@B.co",
    "a@b", "a@@b.co", "a b@c.co", "a@b.c d", "a@.b", "a@b.", "a@b\n.co", "50+", "1-20", "USD", "video", "approved", "pending", "draft", "admin", "TS", "ZZ9", "__x",
  ];
  const probes = {
    text,
    int4: [null, -1, 0, 1, 2, 5, 6, 8, 20, 21, 99, 100, 101, 200, 201, 600, 601, 1000, 1001, 1440, 1441, 1949, 1950, 2100, 2101, 1000000, 1000001],
    jsonb: [[], ["a"], ["a", "b"], ["1", "2", "3", "4", "5", "6", "7", "8"], ["1", "2", "3", "4", "5", "6", "7", "8", "9"], {}],
    date: [null, "2019-01-01", "2024-01-01", "2030-06-30"],
  };
  const cases = [];
  for (const table of TABLES) {
    const row = DATA[table][0];
    for (const { column, type, identity } of columnsOf(table)) {
      if (identity) continue;
      for (const value of probes[type] ?? []) cases.push({ table, column, value, key: keyOf(table, row) });
    }
  }
  const pg = postgres(`${LOAD}
    create temp table r (n int, ok boolean) on commit drop;
    do $t$ declare c jsonb; n int := 0; begin
      for c in select * from jsonb_array_elements(${quote(cases)}) loop
        begin
          execute format('update public.%I t set %I = (jsonb_populate_record(t, $1)).%I where concat_ws(''|'', %s) = $2', c->>'table', c->>'column', c->>'column',
            (select string_agg(quote_ident(v), ',') from jsonb_array_elements_text((${quote(primaryKey)}::jsonb) -> (c->>'table')) v))
            using jsonb_build_object(c->>'column', c->'value'), c->>'key';
          raise exception using errcode = 'ZZ001';
        exception when sqlstate 'ZZ001' then insert into r values (n, true); when unique_violation then insert into r values (n, true);
          when check_violation or not_null_violation or invalid_parameter_value then insert into r values (n, false);
        end;
        n := n + 1;
      end loop;
    end $t$;
    select json_agg(ok order by n) from r;`);
  db.exec("PRAGMA foreign_keys = OFF");
  const differences = [];
  cases.forEach(({ table, column, value }, n) => {
    const row = DATA[table][0];
    const where = primaryKey[table].map((c) => `"${c}" = ?`).join(" AND ");
    let ok = true;
    db.exec("BEGIN");
    try {
      db.prepare(`UPDATE ${table} SET "${column}" = ? WHERE ${where}`).run(cell(table, column, value), ...primaryKey[table].map((c) => toSqlite(row[c])));
    } catch (error) {
      ok = /UNIQUE/.test(error.message);
    }
    db.exec("ROLLBACK");
    if (ok !== pg[n]) differences.push(`${table}.${column} = ${JSON.stringify(value)?.slice(0, 60)}: Postgres ${pg[n] ? "acepta" : "rechaza"}, D1 no coincide`);
  });
  db.exec("PRAGMA foreign_keys = ON");
  assert.deepEqual(differences, []);
  assert.ok(pg.includes(true) && pg.includes(false));
});

test("D1 da los mismos permisos por fila que Postgres", () => {
  const actors = [{ userId: null, mfa: false }, ...DATA.users.flatMap((u) => [{ userId: u.id, mfa: true }, { userId: u.id, mfa: false }])];
  // Cada fila tal como está y con algunos cambios: pasarla a otra empresa, otro curso, otra persona...
  const others = {
    tenant_id: DATA.tenants, course_id: DATA.courses, user_id: DATA.users, instructor_id: DATA.users, reporter_id: DATA.users, group_id: DATA.groups,
    exam_id: DATA.exams, lesson_id: DATA.lessons, question_id: DATA.lesson_questions, application_id: DATA.applications,
  };
  const values = { review_status: ["approved", "review"], status: ["approved", "draft"], role: ["admin", "student"] };
  // Las filas sin cambios se prueban con todas las personas; las cambiadas, con una de cada SAMPLE (1 = todas, tarda más).
  const SAMPLE = Number(process.env.MUESTRA ?? 4);
  const cases = [];
  for (const table of TABLES) {
    const columns = columnsOf(table);
    const neutral = columns.find((c) => !c.identity).column;
    for (const row of DATA[table]) {
      const patches = [{}];
      for (const { column, type, nullable } of columns) {
        if (others[column]) {
          patches.push({ [column]: pick(others[column]).id }, { [column]: pick(others[column]).id });
          if (nullable && chance(0.3)) patches.push({ [column]: null });
        } else if (type === "bool" && chance(0.3)) patches.push({ [column]: !row[column] });
        else if (values[column] && chance(0.5)) patches.push({ [column]: pick(values[column]) });
      }
      for (const patch of patches) cases.push({ table, key: keyOf(table, row), column: Object.keys(patch)[0] ?? neutral, patch });
    }
  }

  const pg = postgres(`${LOAD}
    create temp table c on commit drop as
      select n - 1 as n, e->>'table' as tab, e->>'key' as row_key, e->>'column' as col, e->'patch' as patch, null::jsonb as before, null::jsonb as after from jsonb_array_elements(${quote(cases)}) with ordinality x(e, n);
    do $t$ declare t record; begin
      for t in select key as tab, (select string_agg(quote_ident(v), ',') from jsonb_array_elements_text(value) v) as pk from jsonb_each(${quote(primaryKey)}) loop
        execute format('update c set before = to_jsonb(t), after = to_jsonb(t) || c.patch from public.%I t where c.tab = %L and c.row_key = concat_ws(''|'', %s)', t.tab, t.tab, t.pk);
      end loop;
    end $t$;
    create index on c (tab, n);
    analyze;
    create temp table r (actor int, kind text, what text) on commit drop;
    grant all on r, c to anon, authenticated;
    do $t$
    declare
      a record; t record; k record; v_role text; v_keys text[]; v_count int; v_op text;
      pks jsonb := ${quote(primaryKey)};
    begin
      for a in select n - 1 as n, e from jsonb_array_elements(${quote(actors)}) with ordinality x(e, n) loop
        v_role := case when a.e->>'userId' is null then 'anon' else 'authenticated' end;
        perform set_config('request.jwt.claim.sub', coalesce(a.e->>'userId', ''), true),
                set_config('request.jwt.claims', json_build_object('sub', a.e->>'userId', 'aal', case when (a.e->>'mfa')::boolean then 'aal2' else 'aal1' end)::text, true);
        for t in select key as tab, (select string_agg(quote_ident(v), ',') from jsonb_array_elements_text(value) v) as pk,
          (select string_agg(format('t.%1$I = o.%1$I', v), ' and ') from jsonb_array_elements_text(value) v) as same from jsonb_each(pks) loop
          execute 'set local role ' || v_role;
          begin
            execute format('select array_agg(concat_ws(''|'', %s)) from public.%I', t.pk, t.tab) into v_keys;
          exception when insufficient_privilege then v_keys := null;
          end;
          reset role;
          insert into r select a.n, 'select', t.tab || ' ' || x from unnest(v_keys) x;
          for k in select * from c where tab = t.tab loop
            foreach v_op in array array['update', 'delete', 'insert'] loop
              continue when k.patch <> '{}' and (v_op = 'delete' or (k.n + a.n) % ${SAMPLE} <> 0);
              begin
                if v_op = 'insert' then
                  execute format('delete from public.%1$I t using jsonb_populate_record(null::public.%1$I, $1) o where %2$s', t.tab, t.same) using k.before;
                end if;
                execute 'set local role ' || v_role;
                if v_op = 'insert' then execute format('insert into public.%I overriding system value select (jsonb_populate_record(null::public.%I, $1)).*', t.tab, t.tab) using k.after;
                elsif v_op = 'delete' then execute format('delete from public.%1$I t using jsonb_populate_record(null::public.%1$I, $1) o where %2$s', t.tab, t.same) using k.before;
                else execute format('update public.%1$I t set %2$I = n.%2$I from jsonb_populate_record(null::public.%1$I, $1) n, jsonb_populate_record(null::public.%1$I, $2) o where %3$s', t.tab, k.col, t.same) using k.after, k.before;
                end if;
                get diagnostics v_count = row_count;
                raise exception using errcode = case when v_count > 0 then 'ZZ001' else 'ZZ002' end;
              exception
                when insufficient_privilege or sqlstate 'ZZ002' then null;
                when sqlstate 'ZZ001' or unique_violation or check_violation then
                  reset role; insert into r values (a.n, v_op, k.n::text);
              end;
              reset role;
            end loop;
          end loop;
        end loop;
      end loop;
    end $t$;
    select json_agg(json_build_array(actor, kind, what)) from r;`);

  const expected = new Set(pg.map((r) => r.join(" ")));
  const actual = new Set();
  const statements = new Map();
  const query = (sql, params) => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql).all(...params);
  };
  actors.forEach((actor, a) => {
    const who = actorParams(actor);
    for (const table of TABLES) {
      const pk = primaryKey[table].map((c) => `t."${c}"`).join(" || '|' || ");
      const keys = (command) => query(`SELECT ${pk} AS k FROM ${table} t WHERE ?1 IS ?1 AND ?2 IS ?2 AND ${rowFilter(table, command, actor, "t")}`, who).map((r) => String(r.k));
      for (const key of keys("select")) actual.add(`${a} select ${table} ${key}`);
      const allowed = { update: new Set(keys("update")), delete: new Set(keys("delete")) };
      cases.forEach(({ table: caseTable, key, patch }, n) => {
        if (caseTable !== table) return;
        if (Object.keys(patch).length && (n + a) % SAMPLE !== 0) return;
        if (!Object.keys(patch).length && allowed.delete.has(key)) actual.add(`${a} delete ${n}`);
        const columns = columnsOf(table).map((c) => (c.column in patch ? `?4 AS "${c.column}"` : `"${c.column}"`));
        const passes = (command) =>
          query(
            `SELECT 1 FROM (SELECT ${columns} FROM ${table} t WHERE ${pk} = ?3) n WHERE ?1 IS ?1 AND ?2 IS ?2 AND ?4 IS ?4 AND ${rowCheck(table, command, actor, "n")}`,
            [...who, key, cell(table, Object.keys(patch)[0], Object.values(patch)[0] ?? null)],
          ).length > 0;
        if (allowed.update.has(key) && passes("update")) actual.add(`${a} update ${n}`);
        if (passes("insert")) actual.add(`${a} insert ${n}`);
      });
    }
  });

  const explain = (line) => {
    const [a, command, what] = line.split(" ");
    const detail = command === "select" ? line.split(" ").slice(2).join(" ") : JSON.stringify(cases[what]);
    return `persona ${DATA.users.findIndex((u) => u.id === actors[a].userId)} (mfa ${actors[a].mfa}) ${command} ${detail}`;
  };
  assert.deepEqual([...actual].filter((l) => !expected.has(l)).slice(0, 15).map(explain), [], "D1 permite algo que Postgres prohíbe");
  assert.deepEqual([...expected].filter((l) => !actual.has(l)).slice(0, 15).map(explain), [], "D1 prohíbe algo que Postgres permite");

  // Que coincidan no sirve si los datos no llegan a usar la regla: cada una debe permitir y negar algo.
  const used = new Set(pg.map(([, kind, what]) => `${kind} ${kind === "select" ? what.split(" ")[0] : cases[what].table}`));
  const unused = Object.entries(RULES).flatMap(([table, rules]) =>
    ["select", "insert", "update", "delete"].filter((c) => rules[c] && !used.has(`${c} ${table}`)).map((c) => `${c} ${table}`),
  );
  assert.deepEqual(unused, [], "reglas que ningún dato de prueba ejercita");
  console.log(`${cases.length} cambios y ${actors.length} personas: ${expected.size} permisos concedidos, todos iguales`);
});

test("D1 oculta las mismas columnas privadas", () => {
  const readable = postgres(`
    select json_agg(json_build_array(r, table_name, column_name))
    from information_schema.columns, unnest(array['anon', 'authenticated']) r
    where table_schema = 'public' and has_column_privilege(r, format('public.%I', table_name), column_name, 'select');`).map((r) => r.join(" "));
  const shown = [
    ["anon", { userId: null, mfa: false }],
    ["authenticated", { userId: DATA.users[1].id, mfa: true }],
  ].flatMap(([role, actor]) =>
    TABLES.filter((t) => rowFilter(t, "select", actor) !== "0").flatMap((t) =>
      columnsOf(t).filter((c) => !hiddenColumns(t, actor).includes(c.column)).map((c) => `${role} ${t} ${c.column}`),
    ),
  );
  assert.deepEqual(shown.sort(), readable.sort());
});
