// Copia los datos de Supabase a Cloudflare: tablas y cuentas a D1, archivos a R2. Lo ejecuta .github/workflows/datos.yml.
// En Supabase solo lee. Los registros de GitHub son públicos: aquí solo se escriben nombres de tablas, nunca datos,
// cantidades ni respuestas completas de las API.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const SOURCE = "exrkjkyxlieqqnizvuyl";
const DATABASE = "7c2864be-3726-4281-b239-466a7c29f4fd";
const FILES = "tecnosecurity-archivos";
const WORKER = "tecnosecurity-curso";
/** Tablas que no vienen de una tabla `public`: se llenan aparte o empiezan vacías. */
const ACCOUNT_TABLES = ["users", "stored_files", "sessions", "accounts", "verifications", "mfa_factors", "attempts"];
/** Piezas internas de 0002, no datos: `contexto` tiene una fila fija que los permisos necesitan. */
const INTERNAL = ["contexto", "guardia"];
/** El sitio escribe aquí con cada visita: al comparar puede haber filas de más. */
const LOGS = ["page_views", "app_errors"];
/** D1 acepta 100 KB por orden. */
const MAX_STATEMENT = 100_000;

// --- Lo que se pide a Supabase --------------------------------------------------------------------------

export const COLUMNS_SQL = `
  select json_agg(json_build_object('table', c.table_name, 'column', c.column_name, 'type', c.udt_name) order by c.table_name, c.ordinal_position) as r
  from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
  where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`;

const rows = (query) => `(select coalesce(json_agg(x), '[]'::json) from (${query}) x)`;
// email_verified usa la regla de my_email_verified (supabase/04): una cuenta confirmada sin enviar un correo no cuenta.
const USERS = `
  select u.id, lower(u.email) as email, u.encrypted_password as password, u.created_at, u.updated_at, u.last_sign_in_at,
    u.email_confirmed_at is not null and (u.confirmation_sent_at is not null or exists (
      select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'email'
        and lower(i.identity_data ->> 'email') = lower(u.email) and i.identity_data ->> 'email_verified' = 'true')) as email_verified,
    left(coalesce(u.raw_user_meta_data ->> 'first_name', ''), 80) as first_name, left(coalesce(u.raw_user_meta_data ->> 'last_name', ''), 80) as last_name,
    left(coalesce(u.raw_user_meta_data ->> 'company_name', ''), 80) as company_name, u.raw_user_meta_data ->> 'tenant_id' as signup_tenant,
    left(coalesce(u.raw_user_meta_data ->> 'full_name', ''), 160) as full_name,
    coalesce(u.email, '') = '' or u.deleted_at is not null or u.is_anonymous or coalesce(u.banned_until > now(), false) as unsupported
  from auth.users u`;
const IDENTITIES = `select i.id, i.user_id, i.provider, i.provider_id, i.created_at, i.updated_at from auth.identities i where i.provider <> 'email'`;
const OBJECTS = `
  select o.bucket_id as bucket, o.name as path, (o.metadata ->> 'size')::bigint as size, coalesce(o.metadata ->> 'mimetype', '') as type,
    (select u.id from auth.users u where u.id::text = coalesce(o.owner_id, o.owner::text)) as owner_id, o.created_at
  from storage.objects o`;

/** Todo en una sola consulta: así las tablas son de un mismo instante aunque alguien esté usando el sitio. */
export function snapshotSql(tables) {
  const bad = tables.find((t) => !/^[a-z_]+$/.test(t));
  if (bad) throw new Error("Nombre de tabla inesperado");
  const list = tables.map((t) => `select '${t}' as name, ${rows(`select * from public.${t}`)} as data`).join(" union all ");
  return `select json_build_object('tables', (select json_object_agg(name, data) from (${list}) s), 'users', ${rows(USERS)}, 'identities', ${rows(IDENTITIES)}, 'files', ${rows(OBJECTS)}) as r`;
}

// --- De Postgres a D1 -----------------------------------------------------------------------------------

const time = (value) => (value === null || value === undefined ? null : new Date(value).toISOString());

export function cell(type, value) {
  if (value === null || value === undefined) return null;
  if (type === "timestamptz") return time(value);
  if (type === "bool") return Number(value);
  if (type === "jsonb" || type.startsWith("_")) return JSON.stringify(value);
  return value;
}

/** Filas listas para D1, por tabla. `d1Columns`: { tabla: [columnas] } de la base de destino. */
export function convert({ columns, snapshot, d1Columns }) {
  const types = {};
  for (const c of columns) (types[c.table] ??= {})[c.column] = c.type;
  const source = Object.keys(types).sort();
  const target = Object.keys(d1Columns).filter((t) => !ACCOUNT_TABLES.includes(t)).sort();
  if (source.join() !== target.join()) throw new Error("Las tablas de Supabase y las de D1 no son las mismas");

  const out = {};
  for (const table of source) {
    if (Object.keys(types[table]).sort().join() !== [...d1Columns[table]].sort().join()) throw new Error(`${table}: las columnas no son las mismas`);
    out[table] = snapshot.tables[table].map((row) => Object.fromEntries(Object.entries(types[table]).map(([c, type]) => [c, cell(type, row[c])])));
  }
  // Los logos pasan de la dirección pública de Supabase a la del propio sitio.
  const logos = /^https:\/\/[a-z]+\.supabase\.co\/storage\/v1\/object\/public\/tenant-logos\/([^?#]+).*$/;
  for (const tenant of out.tenants) tenant.logo_url = tenant.logo_url?.replace(logos, "/logos/$1") ?? null;

  if (snapshot.users.some((u) => u.unsupported)) throw new Error("Hay cuentas sin correo, borradas, anónimas o bloqueadas: falta decidir cómo pasarlas");
  if (snapshot.identities.some((i) => i.provider !== "google")) throw new Error("Hay cuentas con una forma de entrar distinta de contraseña o Google");
  if (snapshot.users.some((u) => u.password && !/^\$2[aby]\$/.test(u.password))) throw new Error("Hay contraseñas guardadas con un formato desconocido");

  out.users = snapshot.users.map((u) => ({
    id: u.id, email: u.email, email_verified: Number(u.email_verified), name: `${u.first_name} ${u.last_name}`.trim() || u.full_name, image: null,
    first_name: u.first_name, last_name: u.last_name, company_name: u.company_name, signup_tenant: u.signup_tenant,
    last_sign_in_at: time(u.last_sign_in_at), created_at: time(u.created_at), updated_at: time(u.updated_at ?? u.created_at),
  }));
  const account = (id, user_id, provider_id, account_id, password, from) => ({
    id, user_id, provider_id, account_id, password, created_at: time(from.created_at), updated_at: time(from.updated_at ?? from.created_at),
  });
  out.accounts = [
    ...snapshot.users.filter((u) => u.password).map((u) => account(u.id, u.id, "credential", u.id, u.password, u)),
    ...snapshot.identities.map((i) => account(i.id, i.user_id, "google", i.provider_id, null, i)),
  ];
  out.stored_files = snapshot.files.map((f) => ({ bucket: f.bucket, path: f.path, size: f.size ?? 0, type: f.type, owner_id: f.owner_id, created_at: time(f.created_at) }));
  return out;
}

const literal = (value) => (value === null ? "NULL" : typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`);

/**
 * Órdenes que dejan la base igual que el origen. Van en un solo envío: si una falla, D1 deshace todas.
 * Los disparadores se quitan mientras entran los datos (ya pasaron por esas reglas en Supabase) y vuelven al final.
 */
export function statements({ data, d1Columns, triggers }) {
  const insert = (table, row) => {
    const names = Object.keys(row);
    const sql = `INSERT INTO "${table}" (${names.map((c) => `"${c}"`).join(", ")}) VALUES (${names.map((c) => literal(row[c])).join(", ")})`;
    if (Buffer.byteLength(sql) > MAX_STATEMENT) throw new Error(`${table}: una fila pasa de 100 KB y D1 no la acepta en una orden`);
    return sql;
  };
  return [
    "PRAGMA defer_foreign_keys = on",
    ...triggers.map((t) => `DROP TRIGGER "${t.name}"`),
    ...Object.keys(d1Columns).map((t) => `DELETE FROM "${t}"`),
    ...Object.entries(data).flatMap(([table, list]) => list.map((row) => insert(table, row))),
    ...triggers.map((t) => t.sql),
  ];
}

/** Tablas cuyo contenido en D1 no es el esperado. */
export function differences(data, stored) {
  const key = (row, names) => JSON.stringify(names.map((c) => row[c] ?? null));
  return Object.entries(data).filter(([table, expected]) => {
    if (!LOGS.includes(table) && stored[table].length !== expected.length) return true;
    if (!expected.length) return false;
    const names = Object.keys(expected[0]);
    const found = new Set(stored[table].map((row) => key(row, names)));
    return expected.some((row) => !found.has(key(row, names)));
  }).map(([table]) => table);
}

// --- Las API --------------------------------------------------------------------------------------------

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function copy({ supabaseToken, cloudflareToken, replace, fetch, log }) {
  const ask = async (what, url, options) => {
    const response = await fetch(url, options);
    if (response.ok) return response;
    // De un error solo se muestra la regla que falló (tabla y columna), nunca el texto completo.
    const rule = /(?:NOT NULL|UNIQUE|CHECK|FOREIGN KEY) constraint failed(?:: [a-z_.]+(?:, [a-z_.]+)*)?/.exec(await response.text().catch(() => ""))?.[0];
    throw new Error(`${what}: respuesta ${response.status}${rule ? ` (${rule})` : ""}`);
  };
  // Un JSON roto daría un error con un trozo de la respuesta.
  const json = async (what, ...rest) => (await ask(what, ...rest)).json().catch(() => { throw new Error(`${what}: respuesta ilegible`); });
  const post = (token, body) => ({ method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const supabase = `https://api.supabase.com/v1/projects/${SOURCE}`;
  const read = async (query) => (await json("Leer Supabase", `${supabase}/database/query/read-only`, post(supabaseToken, { query })))[0].r;

  const cloudflare = "https://api.cloudflare.com/client/v4/accounts";
  const accounts = (await json("Leer la cuenta de Cloudflare", cloudflare, { headers: { Authorization: `Bearer ${cloudflareToken}` } })).result;
  if (accounts.length !== 1) throw new Error("La clave de Cloudflare debe servir para una sola cuenta");
  const account = `${cloudflare}/${accounts[0].id}`;
  const d1 = async (what, sql) => (await json(what, `${account}/d1/database/${DATABASE}/query`, post(cloudflareToken, { sql }))).result;
  const select = async (sql) => (await d1("Leer D1", sql))[0].results;

  // CRON_SECRET la crea la publicación del sitio definitivo: desde entonces D1 tiene los datos buenos.
  const secrets = (await json("Leer los nombres de las claves", `${account}/workers/scripts/${WORKER}/secrets`, { headers: { Authorization: `Bearer ${cloudflareToken}` } })).result;
  if (secrets.some((s) => s.name === "CRON_SECRET")) throw new Error("El sitio definitivo ya está en Cloudflare: copiar de Supabase borraría sus datos");

  const d1Columns = {};
  for (const c of await select(
    "SELECT m.name AS t, c.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '\\_cf%' ESCAPE '\\' AND m.name NOT LIKE '%migrations' ORDER BY m.name, c.cid",
  )) if (!INTERNAL.includes(c.t)) (d1Columns[c.t] ??= []).push(c.c);
  const triggers = await select("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name");
  if (!triggers.length) throw new Error("La base de Cloudflare no tiene sus reglas: publica antes el ensayo");
  if (!replace && (await select("SELECT 1 AS hay FROM users LIMIT 1")).length) throw new Error("La copia ya tiene cuentas. Para borrarla y copiar de nuevo, marca la casilla al iniciar la tarea");

  const columns = await read(COLUMNS_SQL);
  const snapshot = await read(snapshotSql([...new Set(columns.map((c) => c.table))]));
  const data = convert({ columns, snapshot, d1Columns });
  const sql = statements({ data, d1Columns, triggers });
  log("Datos de Supabase leídos");

  // Primero los archivos: si algo falla aquí, la base de la copia queda como estaba.
  if (data.stored_files.length) {
    const keys = await json("Leer la clave de archivos de Supabase", `${supabase}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${supabaseToken}` } });
    const key = (keys.find((k) => k.type === "secret") ?? keys.find((k) => k.name === "service_role"))?.api_key;
    if (!key) throw new Error("Supabase no entregó la clave para leer los archivos");
    for (const file of data.stored_files) {
      const path = `${file.bucket}/${file.path}`.split("/").map(encodeURIComponent).join("/");
      const original = Buffer.from(await (await ask("Descargar un archivo", `https://${SOURCE}.supabase.co/storage/v1/object/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })).arrayBuffer());
      if (original.length !== file.size) throw new Error("Un archivo llegó incompleto de Supabase");
      const object = `${account}/r2/buckets/${FILES}/objects/${path}`;
      await ask("Guardar un archivo en R2", object, { method: "PUT", headers: { Authorization: `Bearer ${cloudflareToken}`, "Content-Type": file.type || "application/octet-stream" }, body: original });
      const saved = Buffer.from(await (await ask("Releer un archivo de R2", object, { headers: { Authorization: `Bearer ${cloudflareToken}` } })).arrayBuffer());
      if (digest(saved) !== digest(original)) throw new Error("Un archivo guardado en R2 no es igual al original");
    }
  }
  log("Archivos copiados y comprobados uno por uno");

  await d1("Guardar en D1", `${sql.map((s) => s.trim().replace(/;$/, "")).join(";\n")};`);
  const stored = {};
  for (const table of Object.keys(data)) stored[table] = await select(`SELECT * FROM "${table}"`);
  const wrong = differences(data, stored);
  if (wrong.length) throw new Error(`No quedaron iguales: ${wrong.join(", ")}`);
  if ((await select("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")).map((t) => t.sql).join() !== triggers.map((t) => t.sql).join()) throw new Error("Las reglas de la base no quedaron como estaban");
  log(`Tablas iguales al original: ${Object.keys(data).sort().join(", ")}`);
  log("Las apps autenticadoras no se copian: quien la use debe activarla otra vez en la copia");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { SUPABASE_ACCESS_TOKEN: supabaseToken, CLOUDFLARE_API_TOKEN: cloudflareToken, REEMPLAZAR } = process.env;
  if (!supabaseToken || !cloudflareToken) {
    console.error("Falta el secreto SUPABASE_ACCESS_TOKEN o CLOUDFLARE_API_TOKEN en GitHub");
    process.exit(1);
  }
  await copy({ supabaseToken, cloudflareToken, replace: REEMPLAZAR === "true", fetch, log: console.log }).catch((error) => {
    console.error(error instanceof Error ? error.message : "Error desconocido");
    process.exit(1);
  });
}
