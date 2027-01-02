// Hace las mismas consultas del sitio con supabase-js (contra PostgREST y Postgres) y con el cliente de D1, y compara.
// Necesita lo mismo que equivalencia.mjs y el programa de https://github.com/PostgREST/postgrest/releases en POSTGREST.
//   POSTGREST=./postgrest node --experimental-strip-types --test tests/d1/cliente.mjs        DETALLE=5 muestra diferencias
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { after, before, test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createD1Client } from "../../src/lib/d1/cliente.ts";
import { SERVER } from "../../src/lib/d1/escritura.ts";
import { LOAD, TABLES, columnsOf, db } from "./bases.mjs";
import { likeD1, normal, prepareSqlite, run, TRACK } from "./cambios.mjs";
import { DATA } from "./datos.mjs";
import { SITE_READS } from "./lecturas.mjs";

const COPY = "d1_cliente";
const PORT = 54387;
const SECRET = "clave-de-prueba-solo-para-este-postgrest-local";
const psql = (database, sql) => execFileSync("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-d", database], { input: sql, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "ignore"] });
let server;

before(async () => {
  const current = psql(process.env.PGDATABASE ?? process.env.PGUSER ?? "postgres", "select current_database()").trim();
  // Una copia aparte: PostgREST usa su propia conexión y necesita los datos ya guardados.
  psql("template1", `drop database if exists ${COPY};`);
  psql("template1", `create database ${COPY} template "${current}";`);
  const track = TRACK.slice(0, TRACK.indexOf("create temp table tocadas"));
  psql(COPY, `begin; ${LOAD} ${track} commit; grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role;
    grant usage on schema public, auth to service_role; grant execute on all functions in schema public, auth to service_role;`);
  const user = process.env.PGUSER ?? "postgres";
  const host = process.env.PGHOST ?? "localhost";
  server = spawn(process.env.POSTGREST ?? "postgrest", [], {
    stdio: ["ignore", "ignore", process.env.DETALLE ? "inherit" : "ignore"],
    env: {
      ...process.env, PGRST_DB_URI: `host=${host} port=${process.env.PGPORT ?? 5432} user=${user} dbname=${COPY}`, PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(PORT), PGRST_SERVER_HOST: "127.0.0.1", PGRST_DB_TX_END: "commit-allow-override", PGRST_LOG_LEVEL: "crit",
    },
  });
  const failed = new Promise((_, reject) => server.once("error", reject));
  const ready = async () => {
    for (let n = 0; n < 100; n++) {
      if ((await fetch(`http://127.0.0.1:${PORT}/tenants?select=id&limit=1`).catch(() => null))?.ok) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error("PostgREST no arrancó");
  };
  await Promise.race([ready(), failed]);
  prepareSqlite();
});
after(async () => {
  if (server?.exitCode === null) {
    server.kill();
    await new Promise((done) => server.once("exit", done));
  }
  psql("template1", `drop database if exists ${COPY};`);
});

const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function token(caller) {
  const claims = caller === SERVER ? { role: "service_role" } : caller.userId ? { role: "authenticated", sub: caller.userId, aal: caller.mfa ? "aal2" : "aal1" } : { role: "anon" };
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  return `${body}.${createHmac("sha256", SECRET).update(body).digest("base64url")}`;
}
const original = (caller) =>
  createClient("http://supabase.local", token(caller), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (url, init) => {
        const headers = new Headers(init.headers);
        // Nada se guarda: cada cambio se deshace al terminar.
        headers.set("prefer", [headers.get("prefer"), "tx=rollback"].filter(Boolean).join(","));
        return fetch(String(url).replace("http://supabase.local/rest/v1", `http://127.0.0.1:${PORT}`), { ...init, headers });
      },
    },
  });
const sqlite = {
  async batch(statements) {
    db.exec("SAVEPOINT lote");
    try {
      const results = statements.map(({ sql, params }) => run(sql, params));
      db.exec("RELEASE lote");
      return results.map((rows) => rows.map((row) => ({ ...row })));
    } catch (error) {
      db.exec("ROLLBACK TO lote; RELEASE lote");
      throw likeD1(error);
    }
  },
};

const root = { userId: DATA.users[0].id, mfa: true };
const PEOPLE = [SERVER, root, { ...root, mfa: false }, { userId: null, mfa: false }, ...[1, 4, 8, 13].map((n) => ({ userId: DATA.users[n].id, mfa: true }))];
const label = (caller) => (caller === SERVER ? "servidor" : JSON.stringify(caller));
const sorted = (data) => (Array.isArray(data) ? data.map((row) => JSON.stringify(row)).sort() : JSON.stringify(data));
/** Las filas relacionadas vienen sin orden. */
const inner = (value) => {
  if (Array.isArray(value)) return value.map(inner).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, inner(v)]));
  return value;
};

/** Un recuento sin filas no trae el motivo del error. */
const codeOf = (error) => (error ? error.code ?? "42501" : null);
/** `ask(db)` arma la consulta con cualquiera de los dos clientes. */
async function compare(asks, { ordered = false } = {}) {
  const differences = [];
  let total = 0;
  let withData = 0;
  let refused = 0;
  for (const [title, ask] of asks) {
    for (const caller of PEOPLE) {
      const a = await ask(original(caller));
      db.exec("BEGIN");
      const b = await ask(createD1Client(sqlite, async () => caller)).then((r) => r, (e) => ({ data: null, error: { code: "excepción", message: e.message }, count: null }));
      db.exec("ROLLBACK");
      total++;
      if (a.error) refused++;
      else if (a.data === null ? a.count : Array.isArray(a.data) ? a.data.length : true) withData++;
      const shape = (r) => JSON.stringify([ordered ? inner(normal(r.data))?.length : 0, sorted(inner(normal(r.data))), r.count ?? null, codeOf(r.error)]);
      if (shape(a) === shape(b)) continue;
      const show = (r) => JSON.stringify({ data: r.data, count: r.count, error: r.error }).slice(0, 700);
      differences.push(`${title} como ${label(caller)}\n  supabase: ${show(a)}\n  D1: ${show(b)}`);
    }
  }
  if (process.env.DETALLE) {
    console.log(`${total} consultas (${withData} con datos, ${refused} negadas), ${differences.length} distintas`);
    console.log(differences.slice(0, Number(process.env.DETALLE)).join("\n"));
  }
  assert.deepEqual(differences.slice(0, 10), []);
  return { withData, refused };
}

// --- Las consultas que aparecen en el código del sitio -----------------------------------------------

test("cada lectura del sitio devuelve lo mismo", async () => {
  assert.ok(SITE_READS.length > 80, `solo se encontraron ${SITE_READS.length}`);
  const { withData } = await compare(SITE_READS.map(([table, columns]) => [`${table}: ${columns}`, (c) => c.from(table).select(columns)]));
  assert.ok(withData > 200, `solo ${withData} con datos`);
});

const course = DATA.courses[0];
const tenant = DATA.tenants[0].id;
const users = DATA.users.slice(0, 6).map((u) => u.id);

test("los filtros, el orden y los recuentos dan lo mismo", async () => {
  const courses = (c) => c.from("courses").select("id, title, published, price_cents, estimated_hours, instructor_id");
  await compare([
    ["eq", (c) => courses(c).eq("published", true).eq("tenant_id", tenant)],
    ["match", (c) => courses(c).match({ published: true, tenant_id: tenant })],
    ["neq", (c) => courses(c).neq("tenant_id", tenant)],
    ["neq con vacíos", (c) => courses(c).neq("instructor_id", users[1])],
    ["comparaciones", (c) => courses(c).gt("price_cents", 0).lte("price_cents", 5000)],
    ["horas", (c) => courses(c).gte("estimated_hours", 5).lt("estimated_hours", 20)],
    ["in", (c) => c.from("profiles").select("id, first_name").in("id", users)],
    ["in de textos raros", (c) => c.from("courses").select("id").in("title", ["Curso 1", 'con "comillas", y coma', "ñ(á)"])],
    ["in vacío", (c) => c.from("profiles").select("id").in("id", [])],
    ["in largo", (c) => c.from("profiles").select("id").in("id", [...users, ...Array.from({ length: 150 }, (_, n) => `00000099-0000-4000-8000-${String(n).padStart(12, "0")}`)])],
    ["is null", (c) => courses(c).is("instructor_id", null)],
    ["is true", (c) => courses(c).is("published", true)],
    ["not is null", (c) => courses(c).not("category_id", "is", null)],
    ["or", (c) => courses(c).or("title.ilike.%CURSO 1%,summary.ilike.%a%")],
    ["ilike", (c) => courses(c).ilike("title", "%cUrSo%")],
    ["fecha", (c) => c.from("payments").select("id, created_at").gt("created_at", "2026-06-01T00:00:00.000Z").lt("created_at", "2027-01-01T00:00:00Z")],
    ["recuento", (c) => c.from("memberships").select("user_id", { count: "exact", head: true }).eq("tenant_id", tenant)],
    ["recuento con filas", (c) => c.from("courses").select("id, title", { count: "exact" }).eq("published", true).order("id").range(1, 2)],
    ["uno", (c) => c.from("courses").select("id").eq("id", course.id).single()],
    ["ninguno", (c) => c.from("courses").select("id").eq("slug", "no-existe").single()],
    ["quizá ninguno", (c) => c.from("courses").select("id").eq("slug", "no-existe").maybeSingle()],
    ["quizá varios", (c) => c.from("lessons").select("id").maybeSingle()],
  ]);
});

test("el orden y los vacíos quedan en el mismo sitio", async () => {
  const orders = [["payments", "completed_at"], ["payments", "amount_cents"], ["courses", "created_at"], ["applications", "submitted_at"], ["lessons", "position"]];
  for (const [table, column] of orders) {
    for (const options of [{}, { ascending: false }, { ascending: false, nullsFirst: false }, { ascending: true, nullsFirst: true }]) {
      const ask = (c) => c.from(table).select(`id, ${column}`).order(column, options).order("id").limit(15);
      const [a, b] = [await ask(original(SERVER)), await ask(createD1Client(sqlite, async () => SERVER))];
      assert.deepEqual(normal(b.data), normal(a.data), `${table}.${column} ${JSON.stringify(options)}`);
    }
  }
});

test("guardar responde lo mismo", async () => {
  const id = "000000aa-0000-4000-8000-000000000001";
  const group = DATA.groups[0];
  const lesson = DATA.lessons[0];
  const { refused, withData } = await compare([
    ["alta", (c) => c.from("groups").insert({ id, tenant_id: tenant, name: "Nuevo" }).select("id, name").single()],
    ["alta sin pedir nada", (c) => c.from("groups").insert({ id, tenant_id: tenant, name: "Nuevo" })],
    ["alta de varias", (c) => c.from("groups").insert([{ tenant_id: tenant, name: "Uno" }, { tenant_id: tenant, name: "Dos" }]).select("name, tenant_id")],
    ["alta repetida", (c) => c.from("groups").insert({ tenant_id: group.tenant_id, name: group.name })],
    ["alta sin empresa válida", (c) => c.from("groups").insert({ tenant_id: id, name: "Nuevo" })],
    ["curso nuevo", (c) => c.from("courses").insert({ id, tenant_id: tenant, title: "Nuevo", slug: "nuevo-curso", summary: "" }).select("id, title, published, review_status").single()],
    ["cambio", (c) => c.from("courses").update({ title: "Otro", published: false }).eq("id", course.id).select("id, title, published, what_you_learn")],
    ["cambio sin pedir nada", (c) => c.from("tenants").update({ instructor_share: 10 }).eq("id", tenant)],
    ["cambio no válido", (c) => c.from("tenants").update({ instructor_share: 900 }).eq("id", tenant)],
    ["cambio de ninguna", (c) => c.from("courses").update({ title: "Otro" }).eq("id", id).select("id")],
    ["cambio de lista", (c) => c.from("exam_questions").update({ options: ["a", "b", "ñ"] }).eq("id", DATA.exam_questions[0].id).select("id, options")],
    ["baja", (c) => c.from("groups").delete().eq("id", group.id).select("id, name")],
    ["baja con in", (c) => c.from("lessons").delete().in("id", [lesson.id]).select("id, is_preview")],
    ["guardar o cambiar", (c) => c.from("course_licenses").upsert({ tenant_id: DATA.course_licenses[0].tenant_id, course_id: DATA.course_licenses[0].course_id, seats: 500 }, { onConflict: "tenant_id,course_id" }).select("course_id, seats")],
    ["ajuste", (c) => c.from("platform_settings").upsert({ key: "verify_contact_email", value: true, updated_at: "2026-12-01T00:00:00Z" }).select("key, value")],
    ["sin repetir", (c) => c.from("group_members").upsert(DATA.group_members.slice(0, 2).map(({ group_id, user_id }) => ({ group_id, user_id })), { ignoreDuplicates: true }).select("user_id")],
    ["avance", (c) => c.from("progress").upsert({ user_id: DATA.progress[0].user_id, lesson_id: DATA.progress[0].lesson_id }).select("lesson_id")],
  ]);
  assert.ok(refused > 20 && withData > 20, `${refused} negadas y ${withData} con datos`);
});

test("las funciones se llaman igual", async () => {
  await compare([
    ["tabla", (c) => c.rpc("tenant_members", { p_tenant: tenant })],
    ["una fila", (c) => c.rpc("tenant_private", { p_tenant: tenant }).maybeSingle()],
    ["un valor", (c) => c.rpc("is_enrolled", { p_course: course.id })],
    ["JSON", (c) => c.rpc("admin_overview")],
    ["escritura", (c) => c.rpc("set_member_role", { p_tenant: tenant, p_email: DATA.users[5].email, p_role: "instructor" })],
    ["sin respuesta", (c) => c.rpc("track_view", { p_tenant: null, p_path: "/", p_referrer: null, p_device: null, p_visitor: null })],
    ["con error", (c) => c.rpc("start_exam_attempt", { p_exam: "000000aa-0000-4000-8000-000000000001" })],
    ["del servidor", (c) => c.rpc("redeem_coupon", { p_coupon: DATA.coupons[0].id })],
  ]);
});

test("las columnas de las tablas relacionadas existen", () => {
  for (const [table, columns] of SITE_READS) {
    assert.ok(TABLES.includes(table), table);
    for (const column of columns.replace(/[a-z_]+(![a-z_]+)?\([^()]*(\([^()]*\))?\)/g, "").split(",").map((c) => c.trim()).filter((c) => c && c !== "*")) {
      assert.ok(columnsOf(table).some((c) => c.column === column), `${table}.${column}`);
    }
  }
});
