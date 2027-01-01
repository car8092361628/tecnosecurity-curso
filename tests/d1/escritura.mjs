// Hace los mismos cambios en D1 y en Postgres y compara qué queda guardado: lo que la base hace sola al guardar
// (cupos, revisión de cursos, campos protegidos, auditoría) y a quién se lo permite.
//
// Necesita lo mismo que equivalencia.mjs. MUESTRA=1 prueba más casos y tarda más; DETALLE=20 muestra 20 diferencias.
//   node --experimental-strip-types --test tests/d1/escritura.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { COLUMN_KINDS } from "../../src/lib/d1/columnas.ts";
import { SERVER, deleteBatch, insertBatch, updateBatch, writeError } from "../../src/lib/d1/escritura.ts";
import { LOAD, TABLES, columnsOf, db, postgres, primaryKey, quote } from "./bases.mjs";
import { ALL, TRACK, comparableRows, likeD1, pgName, prepareSqlite, run, touchedRows } from "./cambios.mjs";
import { DATA, SEATS, chance, pick } from "./datos.mjs";

const ROUNDS = process.env.MUESTRA === "1" ? 12 : 3;
const TRIGGERS_SQL = readFileSync("d1/migrations/0002_acciones_automaticas.sql", "utf8");
const WRITABLE = TABLES.filter((t) => !["app_errors", "page_views", "sales_leads", "application_events"].includes(t));

test("las columnas de sí/no, hora y JSON están anotadas", () => {
  const kinds = { bool: "boolean", timestamptz: "time", jsonb: "json", _uuid: "json", _text: "json" };
  for (const table of TABLES) {
    const expected = Object.fromEntries(columnsOf(table).filter((c) => kinds[c.type]).map((c) => [c.column, kinds[c.type]]));
    assert.deepEqual(COLUMN_KINDS[table] ?? {}, expected, table);
  }
});

// --- Casos -------------------------------------------------------------------------------------------

let created = 0;
const newId = () => `000000ff-0000-4000-8000-${(++created).toString(16).padStart(12, "0")}`;
const any = (table) => pick(DATA[table]).id;
const REFERENCES = {
  tenant_id: "tenants", course_id: "courses", user_id: "users", instructor_id: "users", reporter_id: "users", group_id: "groups", exam_id: "exams",
  lesson_id: "lessons", question_id: "lesson_questions", application_id: "applications", category_id: "categories", section_id: "sections",
  reviewed_by: "users", graded_by: "users", handled_by: "users", created_by: "users", verified_by: "users",
};
const VALUES = {
  "courses.review_status": ["approved", "draft", "review", "returned"],
  "applications.status": ["draft", "submitted", "needs_changes", "approved", "rejected", "suspended"],
  "applications.kind": ["company", "instructor"],
  "applications.id_number": ["1-23 456", "ab.9", ""],
  "applications.desired_slug": ["  Mi-Empresa ", "otra"],
  "instructors.status": ["approved", "pending", "rejected"],
  "memberships.role": ["admin", "student", "instructor"],
  "payments.status": ["completed", "refunded", "created", "failed"],
  "payments.provider": ["transferencia", "paypal"],
  "lessons.kind": ["video", "texto", "tarea", "en_vivo"],
  "assignment_submissions.grade": [null, 50, 90],
  "course_licenses.seats": [null, 1, 2],
};
function valueFor(table, { column, type, nullable }, row) {
  if (nullable && chance(0.15)) return null;
  const listed = VALUES[`${table}.${column}`];
  if (listed) return pick(listed);
  if (column === "file_path" && table === "lessons") return pick([`${row.course_id}/x.pdf`, `${row.course_id}x/x.pdf`, "", `${any("courses")}/x.pdf`]);
  if (column === "file_path") return pick([`${row.course_id}/${row.user_id}/x.pdf`, `${row.course_id}/x.pdf`]);
  if (REFERENCES[column]) return any(REFERENCES[column]);
  if (type === "bool") return !row[column];
  if (type === "int4") return (row[column] ?? 0) + pick([1, 5]);
  if (type === "timestamptz") return "2026-12-20T08:00:00.000Z";
  if (type === "date") return pick(["2024-06-01", "2029-01-01"]);
  if (type === "text") return pick(["Cambio", "cambio-2", ""]);
  return undefined;
}
const keyColumns = (table, row) => Object.fromEntries(primaryKey[table].map((c) => [c, row[c]]));
const editable = (table) => columnsOf(table).filter((c) => !c.identity && c.column !== "id");
function patchOf(table, row, size) {
  const patch = {};
  for (let n = 0; n < size; n++) {
    const column = pick(editable(table));
    const value = valueFor(table, column, { ...row, ...patch });
    if (value !== undefined) patch[column.column] = value;
  }
  return patch;
}

/** Una fila nueva: parte de otra, con claves propias y datos de un mismo curso, empresa y persona. */
function newRow(table) {
  const row = { ...pick(DATA[table]) };
  for (const c of columnsOf(table)) if (c.identity) delete row[c.column];
  const id = newId();
  if ("id" in row) row.id = id;
  for (const c of ["slug", "code", "domain", "key", "provider_order_id"]) if (c in row) row[c] = `${row[c]}-${created}`;
  if ("email" in row) row.email = `nuevo${created}@ejemplo.com`;
  for (const c of Object.keys(row)) if (REFERENCES[c] && (primaryKey[table].includes(c) || chance(0.5))) row[c] = any(REFERENCES[c]);
  if (["lesson_questions", "assignment_submissions"].includes(table) && chance(0.8)) delete row.course_id;
  if (table === "application_files") row.path = `${row.application_id}/nuevo.pdf`;
  if (table === "assignment_submissions") {
    const lesson = pick(DATA.lessons.filter((l) => l.kind === "tarea" || chance(0.1)));
    const enrolled = DATA.enrollments.filter((e) => e.course_id === lesson.course_id);
    if (enrolled.length) row.user_id = pick(enrolled).user_id;
    Object.assign(row, { lesson_id: lesson.id, file_path: `${lesson.course_id}/${row.user_id}/x.pdf` });
  }
  const coursesOf = (tenant) => [
    ...DATA.courses.filter((c) => c.tenant_id === tenant).map((c) => c.id),
    ...DATA.course_licenses.filter((l) => l.tenant_id === tenant).map((l) => l.course_id),
    any("courses"),
  ];
  const member = pick(DATA.memberships);
  if (["enrollments", "group_members", "instructors"].includes(table)) row.user_id = member.user_id;
  if (table === "instructors") row.tenant_id = member.tenant_id;
  if (table === "enrollments") {
    row.course_id = pick(coursesOf(member.tenant_id));
    if (chance(0.4)) delete row.tenant_id;
    else row.tenant_id = member.tenant_id;
  }
  if (table === "group_members") row.group_id = pick([...DATA.groups.filter((g) => g.tenant_id === member.tenant_id), pick(DATA.groups)]).id;
  if (table === "group_courses") {
    const group = pick(DATA.groups);
    Object.assign(row, { group_id: group.id, course_id: pick(coursesOf(group.tenant_id)) });
  }
  return chance(0.5) ? { ...row, ...patchOf(table, row, 1) } : row;
}

const as = (userId, mfa = chance(0.85)) => ({ userId, mfa });
/** Quién lo hace: sobre todo, gente que tiene algo que ver con la fila. */
function writerFor(row) {
  if (chance(0.15)) return SERVER;
  if (chance(0.12)) return as(DATA.users[0].id, true);
  if (chance(0.02)) return as(null, false);
  const find = (table, id) => DATA[table].find((x) => x.id === id);
  const course = find("courses", row.course_id ?? row.id) ?? find("courses", (find("exams", row.exam_id) ?? find("lessons", row.lesson_id))?.course_id);
  const tenant = row.tenant_id ?? course?.tenant_id ?? find("groups", row.group_id)?.tenant_id ?? row.id;
  const admins = DATA.memberships.filter((m) => m.tenant_id === tenant && m.role === "admin").map((m) => m.user_id);
  const people = [row.user_id, row.instructor_id, course?.instructor_id, row.id].filter((u) => find("users", u));
  const person = as(chance(0.1) ? any("users") : pick([...admins, ...people, ...people, any("users")]));
  return chance(0.15) ? { ...person, trusted: true } : person;
}

const CONFLICTS = {
  course_licenses: ["tenant_id", "course_id"], platform_settings: ["key"], progress: ["user_id", "lesson_id"],
  assignment_submissions: ["lesson_id", "user_id"], enrollments: "ignore", group_members: "ignore", group_courses: "ignore",
};
// Lo que tiene más reglas se prueba más.
const WEIGHT = {
  courses: 8, applications: 8, enrollments: 10, group_members: 5, group_courses: 5, assignment_submissions: 8, memberships: 3, lessons: 3,
  academic_records: 3, payments: 2, instructors: 3, profiles: 4,
};
const cases = [];
const add = (op, table, row, extra = {}) =>
  cases.push({ op, table, key: keyColumns(table, row), ...extra, writer: writerFor({ ...row, ...(op === "insert" ? extra.values : {}) }) });
for (const table of WRITABLE) {
  for (let n = 0; n < ROUNDS * (WEIGHT[table] ?? 1); n++) {
    for (const column of editable(table)) {
      const row = pick(DATA[table]);
      const value = valueFor(table, column, row);
      if (value !== undefined) add("update", table, row, { values: { ...(chance(0.3) ? patchOf(table, row, 2) : {}), [column.column]: value } });
    }
    for (let k = 0; k < 4; k++) add("delete", table, pick(DATA[table]));
    for (let k = 0; k < 8; k++) {
      const row = newRow(table);
      add("insert", table, row, { values: row });
      if (!CONFLICTS[table]) continue;
      const again = { ...newRow(table), ...(chance(0.7) ? keyColumns(table, pick(DATA[table])) : {}) };
      if (table === "assignment_submissions") {
        const done = pick(DATA.assignment_submissions);
        Object.assign(again, { lesson_id: done.lesson_id, user_id: done.user_id, file_path: `${done.course_id}/${done.user_id}/x.pdf` });
        again.id = done.id;
        delete again.grade;
      }
      add("insert", table, again, { values: again, conflict: CONFLICTS[table] });
    }
  }
}
// Ninguna función del servidor borra empresas en nombre de otra persona: solo lo hace el superadministrador.
for (const c of cases) if (c.op === "delete" && c.table === "tenants" && c.writer.trusted) c.writer = { userId: c.writer.userId, mfa: c.writer.mfa };
for (const writer of [SERVER, as(DATA.users[0].id, true)]) {
  const scarce = { group_id: SEATS.scarceGroup.id, course_id: SEATS.scarceLicense.course_id };
  cases.push({ op: "insert", table: "group_courses", key: scarce, values: scarce, writer });
  for (const { user_id } of DATA.memberships.filter((m) => m.tenant_id === SEATS.fullGroup.tenant_id)) {
    const full = { group_id: SEATS.fullGroup.id, user_id };
    cases.push({ op: "insert", table: "group_members", key: full, values: full, writer });
  }
}
for (const user of DATA.users) cases.push({ op: "delete", table: "users", key: { id: user.id }, writer: SERVER });

// --- Ejecución ---------------------------------------------------------------------------------------
// Cada caso parte de los mismos datos y se deshace.

function runPostgres() {
  const input = cases.map(({ op, table, key, values, conflict, writer }) => ({
    op, table, key, values: values ?? {}, conflict: conflict ?? null, server: writer === SERVER, rules: writer !== SERVER && !writer.trusted, user: writer.userId ?? "", mfa: Boolean(writer.mfa),
  }));
  return postgres(`set local timezone = 'UTC'; ${LOAD}
    ${TRACK}
    create temp table r (n int, res jsonb) on commit drop;
    do $t$
    declare
      c record; v_cols text; v_same text; v_res jsonb; v_count int; v_state text; v_msg text; v_sql text;
      v_tabs jsonb := ${quote(Object.fromEntries(ALL.map((t) => [t, pgName(t)])))};
    begin
      for c in select n - 1 as n, e->>'op' as op, v_tabs ->> (e->>'table') as tab, e->'key' as key, e->'values' as vals, e->'conflict' as conflict,
          (e->>'server')::boolean as server, (e->>'rules')::boolean as rules, e->>'user' as uid, (e->>'mfa')::boolean as mfa from jsonb_array_elements(${quote(input)}) with ordinality x(e, n) loop
        begin
          perform set_config('request.jwt.claim.sub', c.uid, true), set_config('request.jwt.claims',
            case when c.server then '' else json_build_object('sub', nullif(c.uid, ''), 'aal', case when c.mfa then 'aal2' else 'aal1' end)::text end, true);
          select string_agg(quote_ident(k), ',') into v_cols from jsonb_object_keys(c.vals) k;
          select string_agg(format('t.%1$I = o.%1$I', k), ' and ') into v_same from jsonb_object_keys(c.key) k;
          if c.op = 'insert' then
            v_sql := format('insert into %1$s (%2$s) select %2$s from jsonb_populate_record(null::%1$s, $1)', c.tab, v_cols) || case jsonb_typeof(c.conflict)
              when 'string' then ' on conflict do nothing'
              when 'array' then format(' on conflict (%s) do update set %s', (select string_agg(quote_ident(k), ',') from jsonb_array_elements_text(c.conflict) k),
                (select string_agg(format('%1$I = excluded.%1$I', k), ',') from jsonb_object_keys(c.vals) k))
              else '' end;
          elsif c.op = 'update' then
            v_sql := format('update %1$s t set %2$s from jsonb_populate_record(null::%1$s, $1) n, jsonb_populate_record(null::%1$s, $2) o where %3$s', c.tab,
              (select string_agg(format('%1$I = n.%1$I', k), ',') from jsonb_object_keys(c.vals) k), v_same);
          else v_sql := format('delete from %1$s t using jsonb_populate_record(null::%1$s, $2) o where %2$s', c.tab, v_same);
          end if;
          if c.rules then execute 'set local role ' || case when c.uid = '' then 'anon' else 'authenticated' end; end if;
          execute v_sql using c.vals, c.key;
          get diagnostics v_count = row_count;
          reset role;
          v_res := jsonb_build_object('count', v_count, 'rows', pg_temp.cambios());
          raise exception using errcode = 'ZZ001';
        exception
          when sqlstate 'ZZ001' then null;
          when others then
            get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
            v_res := jsonb_build_object('code', v_state, 'message', v_msg);
        end;
        reset role;
        insert into r values (c.n, v_res);
      end loop;
    end $t$;
    select json_agg(res order by n) from r;`);
}

const byKey = (key) => (row, bind) => Object.entries(key).map(([c, v]) => `${row}."${c}" = ${bind(v)}`).join(" AND ");
function runSqlite({ op, table, key, values, conflict, writer }) {
  const options = { returning: "1 AS n" };
  const batch =
    op === "insert" ? insertBatch(table, [values], writer, Array.isArray(conflict) ? { columns: conflict } : conflict, options)
    : op === "update" ? updateBatch(table, values, byKey(key), writer, options)
    : deleteBatch(table, byKey(key), writer, options);
  db.exec("BEGIN");
  try {
    const results = batch.statements.map(({ sql, params }) => run(sql, params));
    return { count: results[batch.results[0]].length, rows: touchedRows() };
  } catch (error) {
    return writeError(likeD1(error));
  } finally {
    db.exec("ROLLBACK");
  }
}

// --- Comparación -------------------------------------------------------------------------------------

const outcome = ({ count, rows }) => ({ count, rows: comparableRows(rows) });

test("guardar lo mismo da lo mismo en D1 y en Postgres", () => {
  prepareSqlite();
  const expected = runPostgres();
  const differences = [];
  const messages = new Set();
  const saved = {};
  let denied = 0;
  cases.forEach((c, n) => {
    const a = expected[n];
    const b = runSqlite(c);
    if (c.op === "update" && c.table === "courses" && c.values.tenant_id) {
      // Quien no administra la empresa pedida no puede mover el curso a ella: las dos bases descartan ese cambio, pero
      // Postgres revisa lo demás antes de descartarlo y D1 después. Solo se nota en dos casos, y D1 queda mejor:
      // un instructor ya no puede dejar su curso en una categoría de otra empresa...
      if (b.message === "Categoría no válida" && !a.code) return;
      // ...y quien administra la empresa del curso puede cambiar su revisión, como en cualquier otro cambio.
      const { tenant_id } = DATA.courses.find((x) => x.id === c.key.id);
      const administers = DATA.memberships.some((m) => m.tenant_id === tenant_id && m.user_id === c.writer.userId && m.role === "admin");
      if (a.message === "Solo puedes enviar el curso a revisión" && !b.code && administers && c.writer.mfa) return;
    }
    const label = `${c.op} ${c.table} ${JSON.stringify(c.key)} ${JSON.stringify(c.values)} ${c.conflict ?? ""} como ${c.writer === SERVER ? "servidor" : JSON.stringify(c.writer)}`;
    if (a.code || b.code) {
      // Sin permiso para la tabla o la columna, Postgres da error y D1 no cambia ninguna fila.
      const nothing = a.code === "42501" && b.count === 0 && !b.rows.length;
      // Los dos lo rechazan, pero uno mira antes el permiso y el otro la regla.
      const order = a.code && b.code && (a.code === "42501" || b.code === "42501");
      const same = a.code === b.code && (a.code !== "P0001" || a.message === b.message);
      if (!nothing && !order && !same) differences.push(`${label}\n  Postgres: ${JSON.stringify(a).slice(0, 300)}\n  D1: ${JSON.stringify(b).slice(0, 300)}`);
      else denied++;
      if (same && a.code === "P0001") messages.add(a.message);
      return;
    }
    const [x, y] = [outcome(a), outcome(b)];
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      const only = (p, q) => p.rows.filter((r) => !q.rows.includes(r)).join("\n    ");
      differences.push(`${label}\n  Postgres (${x.count}): ${only(x, y)}\n  D1 (${y.count}): ${only(y, x)}`);
    } else if (x.rows.length) saved[`${c.op} ${c.table}`] = (saved[`${c.op} ${c.table}`] ?? 0) + 1;
  });
  if (process.env.DETALLE) {
    console.log(`${cases.length} casos, ${denied} rechazados en las dos bases, ${differences.length} distintos. Guardados:`, JSON.stringify(saved));
    console.log(differences.slice(0, Number(process.env.DETALLE)).join("\n\n"));
  }
  assert.deepEqual(differences.slice(0, 20), []);
  // Cada aviso de las reglas tiene que haber salido al menos una vez; si no, no se probó.
  const all = new Set([...TRIGGERS_SQL.matchAll(/RAISE\(ABORT, '([^']+)'\)/g)].map((m) => m[1]));
  assert.deepEqual([...all].filter((m) => !messages.has(m)), []);
});
