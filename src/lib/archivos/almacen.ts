// Archivos en R2 con las mismas llamadas que `supabase.storage`. Primero se comprueba el permiso en D1 y se guarda el
// registro; después, el contenido. Al borrar es al revés: así nunca queda un archivo sin registro.
import type { Actor } from "../d1/permisos.ts";
import type { Database } from "../d1/consultas.ts";
import type { SERVER } from "../d1/escritura.ts";
import { bucketOf, fileVisible, forgetFiles, registerFile, removableFiles, validPath } from "../d1/archivos.ts";

/** La parte de R2 que se usa. */
type StoredObject = { size: number; httpEtag: string; range?: { offset?: number; length?: number; suffix?: number }; httpMetadata?: { contentType?: string } };
type Range = { offset: number; length?: number } | { suffix: number };
export type R2Binding = {
  put(key: string, body: ReadableStream | ArrayBuffer | Uint8Array | string, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string, options?: { range?: Range }): Promise<(StoredObject & { body: ReadableStream; arrayBuffer(): Promise<ArrayBuffer> }) | null>;
  head(key: string): Promise<StoredObject | null>;
  delete(keys: string | string[]): Promise<void>;
};

export type Store = { files: R2Binding; db: Database; secret: () => string };
type Upload = { bucket: string; path: string; type: string; size: number; body: ReadableStream | ArrayBuffer | Uint8Array | null; replace: boolean };
type StorageError = { message: string; statusCode: string };
const problem = (statusCode: string, message: string) => ({ data: null, error: { statusCode, message } as StorageError });
const keyOf = (bucket: string, path: string) => `${bucket}/${path}`;
/** R2 borra hasta 1000 archivos por llamada. */
const DELETE_LIMIT = 1000;

/** R2 necesita saber cuánto pesa lo que llega. Si llega otra cantidad, la subida falla. */
async function withLength(body: Upload["body"], size: number) {
  if (!body) return new Uint8Array();
  if (!(body instanceof ReadableStream)) return body;
  const Fixed = (globalThis as { FixedLengthStream?: new (length: number) => TransformStream }).FixedLengthStream;
  if (Fixed) return body.pipeThrough(new Fixed(size));
  const bytes = await new Response(body).arrayBuffer();
  if (bytes.byteLength !== size) throw new Error("El archivo llegó incompleto");
  return bytes;
}

export async function saveFile({ files, db }: Store, file: Upload, caller: Actor | typeof SERVER) {
  const rules = bucketOf(file.bucket);
  const type = file.type.split(";")[0].trim().toLowerCase();
  if (!rules || !validPath(file.path)) return problem("400", "Invalid key");
  if (!rules.types.includes(type)) return problem("415", `mime type ${type} is not supported`);
  if (!Number.isSafeInteger(file.size) || file.size < 0) return problem("411", "Missing length");
  if (file.size > rules.maxBytes) return problem("413", "The object exceeded the maximum allowed size");
  const registered = await registerFile(db, { bucket: file.bucket, path: file.path, size: file.size, type, replace: file.replace }, caller);
  if (registered === "denied") return problem("403", "Not allowed");
  if (registered === "exists") return problem("409", "The resource already exists");
  try {
    await files.put(keyOf(file.bucket, file.path), await withLength(file.body, file.size), { httpMetadata: { contentType: type } });
  } catch (error) {
    if (registered === "created") await forgetFiles(db, file.bucket, [file.path]);
    console.error(`upload failed: ${file.bucket}`, error instanceof Error ? error.message : error);
    return problem("500", "Upload failed");
  }
  return { data: { path: file.path }, error: null };
}

// --- Enlaces firmados --------------------------------------------------------------------------------

export const FILES_ROUTE = "/api/almacen";
const encoder = new TextEncoder();
const signingKey = (secret: string) => crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
/** Lleva un prefijo propio: la misma clave firma otras cosas y una firma no debe servir para otra. */
const signedText = (bucket: string, path: string, expires: number, download: string) => encoder.encode(JSON.stringify(["enlace-de-archivo", bucket, path, expires, download]));
const toHex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function signedUrl(secret: string, bucket: string, path: string, seconds: number, download: string) {
  const expires = Math.floor(Date.now() / 1000) + seconds;
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), signedText(bucket, path, expires, download));
  return `${FILES_ROUTE}?${new URLSearchParams({ b: bucket, p: path, v: String(expires), ...(download && { d: download }), f: toHex(signature) })}`;
}

const text = (message: string, status: number, headers: Record<string, string> = {}) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers } });
const SAFE_INLINE = /^(video\/(mp4|webm)|audio\/mpeg|image\/(png|jpeg|webp))$/;

/** `bytes=a-b`, `bytes=a-` o `bytes=-n`. Cualquier otra forma se ignora y se entrega el archivo entero. */
function parseRange(header: string | null): Range | undefined {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (from) {
    if (to && Number(to) < Number(from)) return undefined;
    return { offset: Number(from), ...(to && { length: Number(to) - Number(from) + 1 }) };
  }
  return Number(to) > 0 ? { suffix: Number(to) } : undefined;
}

async function deliver(files: R2Binding, key: string, rangeHeader: string | null, download: string | null, cache: string): Promise<Response> {
  const range = parseRange(rangeHeader);
  let object;
  try {
    object = await files.get(key, range && { range });
  } catch (error) {
    // R2 falla si se pide un tramo que empieza después del final.
    const size = range && "offset" in range ? (await files.head(key))?.size : undefined;
    if (range && "offset" in range && size !== undefined && range.offset >= size) return text("", 416, { "Content-Range": `bytes */${size}` });
    throw error;
  }
  if (!object) return text("Archivo no encontrado.", 404);
  const { size } = object;
  const type = object.httpMetadata?.contentType ?? "application/octet-stream";
  const start = !range ? 0 : "suffix" in range ? Math.max(size - range.suffix, 0) : range.offset;
  const end = range && "offset" in range && range.length ? Math.min(start + range.length, size) : size;
  const inline = download === null && SAFE_INLINE.test(type);
  const name = encodeURIComponent(download || key.split("/").pop()!).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(object.body, {
    status: range ? 206 : 200,
    headers: {
      "Content-Type": type,
      "Content-Length": String(end - start),
      "Content-Disposition": inline ? "inline" : `attachment; filename*=UTF-8''${name}`,
      // Los archivos salen del mismo dominio que el sitio: el navegador no debe tratarlos como una página.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Accept-Ranges": "bytes",
      "Cache-Control": cache,
      ETag: object.httpEtag,
      ...(range && { "Content-Range": `bytes ${start}-${end - 1}/${size}` }),
    },
  });
}

/** Entrega un archivo privado a quien tenga un enlace firmado que no haya vencido. */
export async function openSignedFile({ files, secret }: Store, params: URLSearchParams, rangeHeader: string | null): Promise<Response> {
  const [bucket, path, expires, signature] = ["b", "p", "v", "f"].map((name) => params.get(name) ?? "");
  const download = params.get("d");
  const left = Number(expires) - Math.floor(Date.now() / 1000);
  const bytes = Uint8Array.from(signature.match(/^[0-9a-f]{64}$/) ? signature.match(/../g)! : [], (pair) => parseInt(pair, 16));
  const valid = /^\d{1,12}$/.test(expires) && bytes.length === 32 && validPath(path) &&
    (await crypto.subtle.verify("HMAC", await signingKey(secret()), bytes, signedText(bucket, path, Number(expires), download ?? "")));
  if (!valid) return text("Enlace no válido.", 403);
  if (left <= 0) return text("Este enlace venció. Vuelve a abrir la página.", 403);
  return deliver(files, keyOf(bucket, path), rangeHeader, download, `private, max-age=${left}`);
}

/** Los archivos que puede ver cualquiera, como los logos. */
export async function openPublicFile(files: R2Binding, bucket: string, path: string): Promise<Response> {
  if (!bucketOf(bucket)?.public || !validPath(path)) return text("Archivo no encontrado.", 404);
  return deliver(files, keyOf(bucket, path), null, null, "public, max-age=3600");
}

export const LOGOS_ROUTE = "/logos/";
/** El contenido de un logo guardado aquí, sin pasar por internet. */
export async function readLogo(files: R2Binding, url: string): Promise<Uint8Array | null> {
  const path = url.slice(LOGOS_ROUTE.length);
  const object = validPath(path) ? await files.get(keyOf("tenant-logos", path)) : null;
  return object && new Uint8Array(await object.arrayBuffer());
}

/** Los primeros bytes de un archivo, para comprobar qué es. No mira permisos. */
export async function readHead(files: R2Binding, bucket: string, path: string, length: number): Promise<Uint8Array | null> {
  const object = await files.get(keyOf(bucket, path), { range: { offset: 0, length } }).catch(() => null);
  return object && new Uint8Array(await object.arrayBuffer());
}

/** Lo mismo que `supabase.storage` para lo que usa el sitio en el servidor. */
export function createStorage(store: Store, caller: () => Promise<Actor | typeof SERVER>) {
  return {
    from: (bucket: string) => ({
      async createSignedUrl(path: string, seconds: number, { download }: { download?: string } = {}) {
        if (!bucketOf(bucket) || !validPath(path) || !(await fileVisible(store.db, bucket, path, await caller()))) return problem("404", "Object not found");
        return { data: { signedUrl: await signedUrl(store.secret(), bucket, path, seconds, download ?? "") }, error: null };
      },
      async remove(paths: string[]) {
        try {
          const allowed = await removableFiles(store.db, bucket, paths, await caller());
          for (let i = 0; i < allowed.length; i += DELETE_LIMIT) {
            const some = allowed.slice(i, i + DELETE_LIMIT);
            await store.files.delete(some.map((path) => keyOf(bucket, path)));
            await forgetFiles(store.db, bucket, some);
          }
          return { data: allowed.map((name) => ({ name })), error: null };
        } catch (error) {
          console.error(`remove failed: ${bucket}`, error instanceof Error ? error.message : error);
          return problem("500", "Remove failed");
        }
      },
      getPublicUrl: (path: string) => ({ data: { publicUrl: LOGOS_ROUTE + path } }),
    }),
  };
}
