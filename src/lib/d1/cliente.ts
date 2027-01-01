// Cliente de datos para D1 con la misma forma que supabase-js, para que las páginas no cambien:
//   db.from("courses").select("id, title, tenants(name)").eq("published", true).order("title")
// Solo entiende lo que usa el sitio; lo demás falla con un aviso claro. Toda consulta lleva los permisos de quien la hace.
// tests/d1/cliente.mjs compara las respuestas con las de supabase-js contra Postgres.
import { ACTIONS, callAction, type ActionName } from "./acciones.ts";
import { COLUMN_KINDS } from "./columnas.ts";
import { DatabaseError, READS, callRead, lowered, type Database, type ReadName } from "./consultas.ts";
import { SERVER, deleteBatch, encode, insertBatch, updateBatch, writeError, type Batch, type Bind, type Row, type SqlValue } from "./escritura.ts";
import { actorParams, hiddenColumns, reachable, rowFilter, type Actor, type Command } from "./permisos.ts";

export type Caller = Actor | typeof SERVER;
export type ClientError = { code: string; message: string; details: null; hint: null };
export type ClientResult = { data: unknown; error: ClientError | null; count: number | null; status: number; statusText: string };

const fail = (message: string): never => {
  throw new DatabaseError("PGRST100", message);
};
const name = (text: string): string => (/^[a-z][a-z0-9_]*$/.test(text) ? `"${text}"` : fail(`Nombre no válido: ${text}`));

// --- Tablas relacionadas -----------------------------------------------------------------------------

/** Columna propia que apunta a la otra tabla (una sola fila) o columna de la otra que apunta aquí (varias). */
type Relation = { own: string } | { theirs: string };
const TENANT = { tenants: { own: "tenant_id" } } as const;
const RELATIONS: Readonly<Record<string, Readonly<Record<string, Relation>>>> = {
  app_errors: TENANT,
  course_licenses: { ...TENANT, courses: { own: "course_id" } },
  courses: { ...TENANT, categories: { own: "category_id" }, lessons: { theirs: "course_id" }, enrollments: { theirs: "course_id" } },
  enrollments: { ...TENANT, courses: { own: "course_id" } },
  exam_attempts: { exams: { own: "exam_id" } },
  exams: { courses: { own: "course_id" } },
  groups: { ...TENANT, group_members: { theirs: "group_id" }, group_courses: { theirs: "group_id" } },
  instructors: TENANT,
  invitations: { ...TENANT, groups: { own: "group_id" } },
  lessons: { courses: { own: "course_id" } },
  memberships: TENANT,
  payments: { ...TENANT, courses: { own: "course_id" } },
  progress: { lessons: { own: "lesson_id" } },
  sales_leads: TENANT,
  tenant_domains: TENANT,
  tenants: {
    tenant_domains: { theirs: "tenant_id" }, memberships: { theirs: "tenant_id" }, courses: { theirs: "tenant_id" }, course_licenses: { theirs: "tenant_id" },
  },
};
/** Con qué columnas choca un `upsert` que no lo indica: la clave de la tabla. */
const KEYS: Readonly<Record<string, readonly string[]>> = { platform_settings: ["key"], progress: ["user_id", "lesson_id"] };
/** Textos que lee una persona: se ordenan en español, sin separar mayúsculas ni tildes. */
const ALPHABETIC = new Set(["display_name", "name", "title"]);

// --- Columnas pedidas --------------------------------------------------------------------------------

type Field = { column: string } | { embed: string; fields: Field[] };
const isEmbed = (field: Field): field is { embed: string; fields: Field[] } => "embed" in field;

/** "id, title, tenants!fk(name), lessons(count)" */
export function parseFields(text: string): Field[] {
  const fields: Field[] = [];
  let depth = 0;
  let current = "";
  const flush = () => {
    const part = current.replace(/\s+/g, "");
    current = "";
    if (!part) return;
    const embed = /^([a-z_]+)(?:![a-z_]+)?\((.*)\)$/.exec(part);
    if (embed) fields.push({ embed: embed[1], fields: parseFields(embed[2]) });
    else if (part === "*" || /^[a-z][a-z0-9_]*$/.test(part)) fields.push({ column: part });
    else fail(`Columna no admitida: ${part}`);
  };
  for (const char of text) {
    if (char === "," && depth === 0) {
      flush();
      continue;
    }
    if (char === "(") depth++;
    if (char === ")") depth--;
    current += char;
  }
  flush();
  return fields;
}

const actorOf = (caller: Caller): Actor => (caller === SERVER ? { userId: null, mfa: false } : caller);
const visible = (table: string, caller: Caller, row: string) => (caller === SERVER ? "1" : rowFilter(table, "select", caller, row));

/** Usar una tabla o una columna reservada falla, igual que en Postgres. */
function checkAccess(table: string, columns: readonly string[], caller: Caller, command: Command = "select"): void {
  if (caller === SERVER) return;
  const hidden = hiddenColumns(table, caller);
  if (!reachable(table, command, caller) || columns.some((c) => hidden.includes(c) || (c === "*" && hidden.length))) {
    throw new DatabaseError("42501", `permission denied for table ${table}`);
  }
}

/** Las filas de otra tabla, como texto JSON. D1 admite 32 argumentos por función: 16 columnas. */
function embedSql(parent: string, row: string, { embed, fields }: { embed: string; fields: Field[] }, caller: Caller, depth: number): string {
  const relation = RELATIONS[parent]?.[embed] ?? fail(`${parent} no se relaciona con ${embed}`);
  const alias = `rel${depth}`;
  const link = "own" in relation ? `${alias}.id = ${row}.${name(relation.own)}` : `${alias}.${name(relation.theirs)} = ${row}.id`;
  const source = `FROM ${name(embed)} ${alias} WHERE ${link} AND ${visible(embed, caller, alias)}`;
  if (fields.length === 1 && !isEmbed(fields[0]) && fields[0].column === "count") {
    checkAccess(embed, [], caller);
    return `(SELECT json_array(json_object('count', count(*))) ${source})`;
  }
  checkAccess(embed, fields.filter((f) => !isEmbed(f)).map((f) => (f as { column: string }).column), caller);
  if (fields.length > 16) fail(`Demasiadas columnas de ${embed}`);
  const pairs = fields.map((f) => {
    if (isEmbed(f)) return `'${f.embed}', json(${embedSql(embed, alias, f, caller, depth + 1)})`;
    return f.column === "*" ? fail(`Indica las columnas de ${embed}`) : `'${f.column}', ${alias}.${name(f.column)}`;
  });
  const object = `json_object(${pairs.join(", ")})`;
  return "own" in relation ? `(SELECT ${object} ${source})` : `(SELECT json_group_array(${object}) ${source})`;
}

/** De como lo guarda D1 a como lo espera el sitio. */
function decode(table: string, fields: Field[], row: Row): Row {
  const result: Row = {};
  const embeds = new Map(fields.filter(isEmbed).map((f) => [f.embed, f.fields]));
  for (const [key, value] of Object.entries(row)) {
    const inner = embeds.get(key);
    const kind = COLUMN_KINDS[table]?.[key];
    if (inner) {
      const parsed = typeof value === "string" ? JSON.parse(value) : value;
      result[key] = Array.isArray(parsed) ? parsed.map((r) => decode(key, inner, r)) : parsed && decode(key, inner, parsed as Row);
    } else if (value !== null && kind === "boolean") result[key] = value === 1;
    else if (value !== null && kind === "json") result[key] = JSON.parse(value as string);
    else result[key] = value;
  }
  return result;
}

// --- Consulta ----------------------------------------------------------------------------------------

type Filter = { columns: string[]; sql: (row: string, bind: Bind) => string };
type Order = { column: string; ascending: boolean; nullsFirst: boolean };
type Operation =
  | { kind: "select" }
  | { kind: "insert"; rows: Row[]; conflict?: Parameters<typeof insertBatch>[3] }
  | { kind: "update"; values: Row }
  | { kind: "delete" };
const collator = new Intl.Collator("es");

const COMPARE = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
const compare = (column: string, operator: keyof typeof COMPARE, value: unknown): Filter => ({
  columns: [column], sql: (row, bind) => `${row}.${name(column)} ${COMPARE[operator]} ${bind(value, column)}`,
});
function contains(column: string, pattern: string): Filter {
  // LIKE de D1 no admite textos largos ni iguala Á y á: se busca el texto tal cual.
  const text = /^%([^%]*)%$/.exec(pattern)?.[1] ?? fail(`Búsqueda no admitida: ${pattern}`);
  return { columns: [column], sql: (row, bind) => `instr(${lowered(`${row}.${name(column)}`)}, ${lowered(bind(text))}) > 0` };
}

abstract class Response implements PromiseLike<ClientResult> {
  private one: "single" | "maybe" | null = null;
  protected abstract run(): Promise<{ data: unknown; count?: number | null }>;

  single(): this {
    this.one = "single";
    return this;
  }
  maybeSingle(): this {
    this.one = "maybe";
    return this;
  }
  /** Solo sirve para los tipos de TypeScript. */
  returns(): this {
    return this;
  }
  then<A = ClientResult, B = never>(done?: ((value: ClientResult) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return this.result().then(done, failed);
  }
  private async result(): Promise<ClientResult> {
    try {
      const { data, count = null } = await this.run();
      if (!this.one) return { data, error: null, count, status: 200, statusText: "OK" };
      const rows = Array.isArray(data) ? data : [data];
      if (rows.length > 1 || (!rows.length && this.one === "single")) {
        throw new DatabaseError("PGRST116", "Cannot coerce the result to a single JSON object");
      }
      return { data: rows[0] ?? null, error: null, count, status: 200, statusText: "OK" };
    } catch (error) {
      const { code, message } = error instanceof DatabaseError ? error : writeError(error);
      // Una consulta que D1 no entiende es un fallo nuestro: que se vea en los registros.
      if (code === "XX000" || code === "PGRST100") console.error("D1:", message);
      return { data: null, error: { code, message, details: null, hint: null }, count: null, status: 400, statusText: "Bad Request" };
    }
  }
}

class Query extends Response {
  private operation: Operation = { kind: "select" };
  private fields: Field[] | null = null;
  private readonly filters: Filter[] = [];
  private readonly orders: Order[] = [];
  private max: number | null = null;
  private skip = 0;
  private counting = false;
  private head = false;
  private readonly db: Database;
  private readonly table: string;
  private readonly caller: () => Promise<Caller>;

  constructor(db: Database, table: string, caller: () => Promise<Caller>) {
    super();
    this.db = db;
    this.table = table;
    this.caller = caller;
  }

  select(columns = "*", options: { count?: "exact"; head?: boolean } = {}): this {
    this.fields = parseFields(columns);
    this.counting = options.count === "exact";
    this.head = options.head ?? false;
    return this;
  }
  insert(rows: Row | Row[]): this {
    this.operation = { kind: "insert", rows: [rows].flat() };
    return this;
  }
  upsert(rows: Row | Row[], options: { onConflict?: string; ignoreDuplicates?: boolean } = {}): this {
    const columns = options.onConflict?.split(",").map((c) => c.trim()) ?? KEYS[this.table];
    if (!options.ignoreDuplicates && !columns) fail(`Falta onConflict al guardar en ${this.table}`);
    this.operation = { kind: "insert", rows: [rows].flat(), conflict: options.ignoreDuplicates ? "ignore" : { columns } };
    return this;
  }
  update(values: Row): this {
    this.operation = { kind: "update", values };
    return this;
  }
  delete(): this {
    this.operation = { kind: "delete" };
    return this;
  }

  private where(filter: Filter): this {
    this.filters.push(filter);
    return this;
  }
  eq(column: string, value: unknown): this {
    return this.where(compare(column, "eq", value));
  }
  neq(column: string, value: unknown): this {
    return this.where(compare(column, "neq", value));
  }
  gt(column: string, value: unknown): this {
    return this.where(compare(column, "gt", value));
  }
  gte(column: string, value: unknown): this {
    return this.where(compare(column, "gte", value));
  }
  lt(column: string, value: unknown): this {
    return this.where(compare(column, "lt", value));
  }
  lte(column: string, value: unknown): this {
    return this.where(compare(column, "lte", value));
  }
  match(values: Row): this {
    for (const [column, value] of Object.entries(values)) this.eq(column, value);
    return this;
  }
  /** La lista viaja en un solo valor: D1 admite 100 por consulta. */
  in(column: string, values: readonly unknown[]): this {
    return this.where({
      columns: [column],
      sql: (row, bind) => `${row}.${name(column)} IN (SELECT value FROM json_each(${bind(JSON.stringify(values.map((v) => encode(this.table, column, v))))}))`,
    });
  }
  is(column: string, value: null | boolean): this {
    return this.where({ columns: [column], sql: (row, bind) => `${row}.${name(column)} IS ${bind(value, column)}` });
  }
  not(column: string, operator: "is", value: null): this {
    if (operator !== "is" || value !== null) fail(`Filtro no admitido: not ${operator}`);
    return this.where({ columns: [column], sql: (row) => `${row}.${name(column)} IS NOT NULL` });
  }
  ilike(column: string, pattern: string): this {
    return this.where(contains(column, pattern));
  }
  /** Solo búsquedas de texto: "title.ilike.%seguridad%,summary.ilike.%seguridad%" */
  or(text: string): this {
    const options = text.split(",").map((part) => {
      const [, column, pattern] = /^([a-z_]+)\.ilike\.([^]*)$/.exec(part) ?? fail(`Filtro no admitido: ${part}`);
      return contains(column, pattern);
    });
    return this.where({ columns: options.flatMap((o) => o.columns), sql: (row, bind) => `(${options.map((o) => o.sql(row, bind)).join(" OR ")})` });
  }
  order(column: string, { ascending = true, nullsFirst = !ascending }: { ascending?: boolean; nullsFirst?: boolean } = {}): this {
    this.orders.push({ column, ascending, nullsFirst });
    return this;
  }
  limit(count: number): this {
    this.max = count;
    return this;
  }
  range(from: number, to: number): this {
    this.skip = from;
    this.max = to - from + 1;
    return this;
  }

  protected async run(): Promise<{ data: unknown; count?: number | null }> {
    const caller = await this.caller();
    checkAccess(this.table, [...this.filters.flatMap((f) => f.columns), ...this.orders.map((o) => o.column)], caller, this.operation.kind);
    if (this.operation.kind !== "select") return this.write(caller);
    return this.read(caller);
  }

  private readonly condition = (row: string, bind: Bind): string => this.filters.map((f) => f.sql(row, bind)).join(" AND ") || "1";

  private async read(caller: Caller): Promise<{ data: unknown; count?: number | null }> {
    const fields = this.fields ?? parseFields("*");
    checkAccess(this.table, fields.filter((f) => !isEmbed(f)).map((f) => (f as { column: string }).column), caller);
    const params: SqlValue[] = [...actorParams(actorOf(caller))];
    const bind: Bind = (value, column = "") => `?${params.push(encode(this.table, column, value))}`;
    const source = `FROM ${name(this.table)} t WHERE (${this.condition("t", bind)}) AND ${visible(this.table, caller, "t")}`;
    const statement = (sql: string) => {
      const used = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
      return { sql, params: params.slice(0, used) };
    };
    const count = this.counting ? [statement(`SELECT count(*) AS n ${source}`)] : [];
    if (this.head) return { data: null, count: count.length ? ((await this.db.batch(count))[0][0].n as number) : null };

    const columns = fields.map((f) => {
      if (isEmbed(f)) return `${embedSql(this.table, "t", f, caller, 1)} AS ${name(f.embed)}`;
      return f.column === "*" ? "t.*" : `t.${name(f.column)}`;
    });
    // D1 ordena los textos por código (Z antes que a): si se piden todas las filas, se ordenan aquí.
    const sortHere = this.max === null && this.orders.some((o) => ALPHABETIC.has(o.column));
    if (sortHere) columns.push(...this.orders.map((o, i) => `t.${name(o.column)} AS orden_${i}`));
    const by = this.orders.map((o) => `t.${name(o.column)} ${o.ascending ? "ASC" : "DESC"} NULLS ${o.nullsFirst ? "FIRST" : "LAST"}`).join(", ");
    const page = this.max === null ? "" : ` LIMIT ${Number(this.max)} OFFSET ${Number(this.skip)}`;
    const [rows, total] = await this.db.batch([statement(`SELECT ${columns.join(", ")} ${source}${by ? ` ORDER BY ${by}` : ""}${page}`), ...count]);
    if (sortHere) {
      rows.sort(this.compareRows);
      for (const row of rows) for (const i of this.orders.keys()) delete row[`orden_${i}`];
    }
    return { data: rows.map((row) => decode(this.table, fields, row)), count: total ? (total[0].n as number) : null };
  }

  private readonly compareRows = (a: Row, b: Row): number => {
    for (const [i, { column, ascending, nullsFirst }] of this.orders.entries()) {
      const [x, y] = [a[`orden_${i}`], b[`orden_${i}`]] as (string | number | null)[];
      if (x === y) continue;
      if (x === null || y === null) return (x === null) === nullsFirst ? -1 : 1;
      const order = ALPHABETIC.has(column) ? collator.compare(String(x), String(y)) : x < y ? -1 : 1;
      if (order) return ascending ? order : -order;
    }
    return 0;
  };

  private async write(caller: Caller): Promise<{ data: unknown }> {
    const fields = this.fields;
    let returning: string | undefined;
    if (fields) {
      if (fields.some(isEmbed)) fail("Al guardar no se pueden pedir datos de otra tabla");
      const columns = fields.map((f) => (f as { column: string }).column);
      checkAccess(this.table, columns, caller);
      returning = columns.map((c) => (c === "*" ? "*" : name(c))).join(", ");
    }
    const { operation } = this;
    let batch: Batch;
    if (operation.kind === "insert") {
      if (!operation.rows.length) return { data: fields ? [] : null };
      batch = insertBatch(this.table, operation.rows, caller, operation.conflict, { returning });
    } else if (operation.kind === "update") batch = updateBatch(this.table, operation.values, this.condition, caller, { returning });
    else batch = deleteBatch(this.table, this.condition, caller, { returning });
    const results = await this.db.batch(batch.statements).catch((error: unknown): never => {
      const { code, message } = writeError(error);
      // El sitio reconoce este aviso por su texto en inglés.
      throw new DatabaseError(code, code === "42501" ? `new row violates row-level security policy for table "${this.table}"` : message);
    });
    return { data: fields ? batch.results.flatMap((n) => results[n]).map((row) => decode(this.table, fields, row)) : null };
  }
}

class Call extends Response {
  private readonly db: Database;
  private readonly fn: string;
  private readonly args: Row;
  private readonly caller: () => Promise<Caller>;
  constructor(db: Database, fn: string, args: Row, caller: () => Promise<Caller>) {
    super();
    this.db = db;
    this.fn = fn;
    this.args = args;
    this.caller = caller;
  }
  protected async run(): Promise<{ data: unknown }> {
    const caller = await this.caller();
    if (Object.hasOwn(READS, this.fn)) return { data: await callRead(this.db, this.fn as ReadName, this.args, caller) };
    if (!Object.hasOwn(ACTIONS, this.fn)) throw new DatabaseError("PGRST202", `La función ${this.fn} todavía no existe en D1`);
    return { data: (await callAction(this.db, this.fn as ActionName, this.args as never, caller)) ?? null };
  }
}

/** `caller` se pregunta en cada consulta: la persona puede iniciar sesión a mitad de una petición. */
export const createD1Client = (db: Database, caller: () => Promise<Caller>) => ({
  from: (table: string) => new Query(db, table, caller),
  rpc: (fn: string, args: Row = {}) => new Call(db, fn, args, caller),
});
