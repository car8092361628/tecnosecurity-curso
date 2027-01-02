// Quién puede subir, ver y borrar cada archivo: lo mismo que los buckets y políticas de Storage de supabase/*.sql.
// El contenido está en R2 y aquí solo su registro (`stored_files`). tests/d1/archivos.mjs compara estos permisos con Postgres.
import type { Database } from "./consultas.ts";
import { SERVER, type Statement } from "./escritura.ts";
import { UID, actorParams, editsApplication, editsCourse, enrolled, rowFilter, superAdmin, tenantAdmin, viewsApplication, type Actor } from "./permisos.ts";

type Caller = Actor | typeof SERVER;
type Bucket = {
  /** Lo ve cualquiera, sin enlace firmado. */
  public?: true;
  maxBytes: number;
  types: readonly string[];
  insert: string;
  select: string;
  /** Subir encima de un archivo que ya existe. Sin esto, no se puede. */
  replace?: string;
  delete: string;
};

// Valores de cada consulta, después de los de la persona (?1 y ?2).
const BUCKET = "?3";
const PATH = "?4";
const FOLDER = "?5";
const SUBFOLDER = "?6";

const MB = 1024 * 1024;
const PICTURES = ["image/png", "image/jpeg", "image/webp"];
const VIDEOS = ["video/mp4", "video/webm"];
const OFFICE = ["wordprocessingml.document", "spreadsheetml.sheet", "presentationml.presentation"].map((kind) => `application/vnd.openxmlformats-officedocument.${kind}`);
const DOCUMENTS = ["application/pdf", "application/zip", "application/x-zip-compressed", "text/plain", ...OFFICE];

const ownFolder = `${FOLDER} = ${UID}`;
const ownWork = `${SUBFOLDER} = ${UID}`;
const onApplication = (rule: (row: string) => string) => `(SELECT ${rule("carpeta")} FROM (SELECT ${FOLDER} AS application_id) carpeta)`;

export const BUCKETS: Readonly<Record<string, Bucket>> = {
  // <curso>/<archivo>
  "course-files": {
    maxBytes: 50 * MB,
    types: [...VIDEOS, "audio/mpeg", ...PICTURES, ...DOCUMENTS],
    insert: editsCourse(FOLDER),
    replace: editsCourse(FOLDER),
    delete: editsCourse(FOLDER),
    select: `(${editsCourse(FOLDER)} OR ${enrolled(FOLDER)})`,
  },
  // <curso>/<alumno>/<archivo>. Una entrega ya calificada no se borra.
  submissions: {
    maxBytes: 50 * MB,
    types: [...PICTURES, ...DOCUMENTS],
    insert: `(${ownWork} AND ${enrolled(FOLDER)})`,
    select: `(${ownWork} OR ${editsCourse(FOLDER)})`,
    delete: `(${ownWork} AND NOT EXISTS (SELECT 1 FROM assignment_submissions WHERE file_path = ${PATH} AND grade IS NOT NULL))`,
  },
  // <solicitud>/<archivo>
  "application-files": {
    maxBytes: 50 * MB,
    types: ["application/pdf", ...PICTURES, ...VIDEOS],
    insert: onApplication(editsApplication),
    select: onApplication(viewsApplication),
    delete: onApplication(editsApplication),
  },
  // <persona>/<archivo>
  "academic-files": {
    maxBytes: 5 * MB,
    types: ["application/pdf", ...PICTURES],
    insert: ownFolder,
    select: `(${ownFolder} OR ${superAdmin})`,
    delete: ownFolder,
  },
  // <empresa>/<archivo>
  "tenant-logos": {
    public: true,
    maxBytes: MB,
    types: PICTURES,
    insert: tenantAdmin(FOLDER),
    replace: tenantAdmin(FOLDER),
    delete: tenantAdmin(FOLDER),
    select: "1",
  },
};

export const bucketOf = (name: string): Bucket | undefined => (Object.hasOwn(BUCKETS, name) ? BUCKETS[name] : undefined);

/** Carpetas y nombre sin partes vacías ni `..`, y sin letras de control. */
export const validPath = (path: string): boolean =>
  path.length <= 400 && !/[\u0000-\u001f\u007f\\]/.test(path) && path.split("/").length > 1 && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

/** Vistas previas gratis: con sesión, el archivo de una lección abierta de un curso publicado. La persona debe poder ver ambos. */
const openLesson = (actor: Actor) => `EXISTS (SELECT 1 FROM lessons l JOIN courses c ON c.id = l.course_id
  WHERE l.file_path = ${PATH} AND l.is_preview = 1 AND c.published = 1 AND ${rowFilter("lessons", "select", actor, "l")} AND ${rowFilter("courses", "select", actor, "c")})`;

export type FileCommand = "insert" | "select" | "replace" | "delete";
/** La condición en SQL. Quien no inició sesión solo ve lo público. Para borrar o reemplazar también hay que poder ver. */
function condition(bucket: string, command: FileCommand, caller: Caller): string {
  const rules = bucketOf(bucket);
  if (!rules) return "0";
  if (caller === SERVER) return "1";
  if (!caller.userId) return rules.public && command === "select" ? "1" : "0";
  const select = bucket === "course-files" ? `(${rules.select} OR ${openLesson(caller)})` : rules.select;
  if (command === "select") return select;
  if (command === "insert") return rules.insert;
  const rule = rules[command];
  return rule ? `(${select} AND ${rule})` : "0";
}

const statement = (sql: string, caller: Caller, bucket: string, path: string, ...more: (string | number | null)[]): Statement => {
  const folders = path.split("/").slice(0, -1);
  const actor: Actor = caller === SERVER ? { userId: null, mfa: false } : caller;
  const params = [...actorParams(actor), bucket, path, folders[0] ?? null, folders[1] ?? null, ...more];
  const used = Math.max(0, ...[...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
  return { sql, params: params.slice(0, used) };
};

const STORED = `EXISTS (SELECT 1 FROM stored_files WHERE bucket = ${BUCKET} AND path = ${PATH})`;

/** Si la persona puede hacer eso con el archivo, exista o no. */
export async function fileAllowed(db: Database, command: FileCommand, bucket: string, path: string, caller: Caller): Promise<boolean> {
  const [[{ allowed }]] = await db.batch([statement(`SELECT coalesce(${condition(bucket, command, caller)}, 0) AS allowed`, caller, bucket, path)]);
  return allowed === 1;
}

/** Si el archivo existe y la persona puede verlo. */
export async function fileVisible(db: Database, bucket: string, path: string, caller: Caller): Promise<boolean> {
  const [[{ visible }]] = await db.batch([statement(`SELECT coalesce(${STORED} AND ${condition(bucket, "select", caller)}, 0) AS visible`, caller, bucket, path)]);
  return visible === 1;
}

export type NewFile = { bucket: string; path: string; size: number; type: string; replace: boolean };
/** Registra un archivo antes de subirlo y dice si la fila es nueva. */
export async function registerFile(db: Database, file: NewFile, caller: Caller): Promise<"denied" | "exists" | "created" | "replaced"> {
  const { bucket, path, size, type } = file;
  const may = (command: FileCommand) => `coalesce(${condition(bucket, command, caller)}, 0)`;
  const save = `INSERT INTO stored_files (bucket, path, size, type, owner_id) SELECT ${BUCKET}, ${PATH}, ?7, ?8, ?9 WHERE ${may("insert")}`;
  const rest = [size, type, caller === SERVER ? null : caller.userId] as const;
  const [[before], saved] = await db.batch([
    statement(`SELECT ${STORED} AS stored, ${may("insert")} AS allowed`, caller, bucket, path),
    file.replace
      ? statement(`${save} AND (NOT ${STORED} OR ${may("replace")})
          ON CONFLICT (bucket, path) DO UPDATE SET size = excluded.size, type = excluded.type, owner_id = excluded.owner_id RETURNING path`, caller, bucket, path, ...rest)
      : statement(`${save} ON CONFLICT (bucket, path) DO NOTHING RETURNING path`, caller, bucket, path, ...rest),
  ]);
  if (saved.length) return before.stored ? "replaced" : "created";
  return before.allowed && !file.replace ? "exists" : "denied";
}

/** De una lista, los archivos que la persona puede borrar. */
export async function removableFiles(db: Database, bucket: string, paths: readonly string[], caller: Caller): Promise<string[]> {
  if (caller === SERVER || !paths.length) return [...paths];
  const answers = await db.batch(paths.map((path) => statement(`SELECT coalesce(${condition(bucket, "delete", caller)}, 0) AS allowed`, caller, bucket, path)));
  return paths.filter((_, i) => answers[i][0].allowed === 1);
}

/** Quita el registro de archivos que ya no están en R2. */
export async function forgetFiles(db: Database, bucket: string, paths: readonly string[]): Promise<void> {
  await db.batch([{ sql: "DELETE FROM stored_files WHERE bucket = ?1 AND path IN (SELECT value FROM json_each(?2))", params: [bucket, JSON.stringify(paths)] }]);
}
