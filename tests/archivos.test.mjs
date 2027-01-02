// Subir, abrir y borrar archivos en los motores locales de D1 y R2. No sale a internet.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { createStorage, openPublicFile, openSignedFile, readHead, readLogo, saveFile } from "../src/lib/archivos/almacen.ts";
import { SERVER } from "../src/lib/d1/escritura.ts";
import { fromBinding } from "../src/lib/d1/conexion.ts";
import { fromThisSite } from "../src/lib/mismo-sitio.ts";

const ana = { userId: "00000001-0000-4000-8000-000000000001", mfa: false };
const luis = { userId: "00000001-0000-4000-8000-000000000002", mfa: false };
let mf, binding, store;

before(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default {}", compatibilityDate: "2026-12-31", d1Databases: { DB: "archivos" }, r2Buckets: { FILES: "archivos" },
  }));
  binding = await mf.getD1Database("DB");
  for (const file of readdirSync("d1/migrations").sort()) {
    const sql = readFileSync(`d1/migrations/${file}`, "utf8").replace(/^\s*--.*$/gm, "");
    await binding.batch(sql.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[\s\S]+?;[ \t]*$/gm).map((s) => binding.prepare(s)));
  }
  await binding.batch([ana, luis].map((p, n) => binding.prepare("INSERT INTO users (id, email) VALUES (?, ?)").bind(p.userId, `p${n}@ejemplo.com`)));
  store = { files: await mf.getR2Bucket("FILES"), db: fromBinding(binding), secret: () => "clave-de-prueba-de-mas-de-treinta-y-dos-letras" };
});
after(() => mf?.dispose());

const bytes = (text) => new TextEncoder().encode(text);
const save = (path, text, who = ana, more = {}) =>
  saveFile(store, { bucket: "academic-files", path, type: "application/pdf", size: bytes(text).length, body: bytes(text), replace: false, ...more }, who);
const as = (who) => createStorage(store, async () => who).from("academic-files");
const open = (url, range = null) => openSignedFile(store, new URL(url, "https://x.co").searchParams, range);
const code = async (result) => (await result).error?.statusCode ?? "ok";

test("solo sube quien puede, con el tipo y el tamaño permitidos", async () => {
  const mine = `${ana.userId}/subida.pdf`;
  assert.equal(await code(save(mine, "%PDF-1", luis)), "403");
  assert.equal(await code(save(mine, "%PDF-1", { userId: null, mfa: false })), "403");
  assert.equal(await code(save(mine, "x", ana, { type: "text/html" })), "415");
  assert.match((await save(mine, "x", ana, { type: "text/html" })).error.message, /mime|type/i);
  assert.equal(await code(save(mine, "x", ana, { size: 5 * 1024 * 1024 + 1 })), "413");
  assert.equal(await code(save(mine, "x", ana, { size: NaN })), "411");
  for (const path of ["suelto.pdf", `${ana.userId}/../x.pdf`, `${ana.userId}//x.pdf`, `/${ana.userId}/x.pdf`]) assert.equal(await code(save(path, "x")), "400", path);
  assert.equal(await code(saveFile(store, { bucket: "otro", path: mine, type: "application/pdf", size: 1, body: bytes("x") }, ana)), "400");
  assert.equal(await store.files.head(`academic-files/${mine}`), null);
  assert.equal(await code(save(mine, "%PDF-1")), "ok");
  assert.equal(await code(save(mine, "%PDF-2")), "409");
  assert.equal(new TextDecoder().decode(await readHead(store.files, "academic-files", mine, 5)), "%PDF-");
});

test("si el contenido no llega completo, no queda registro", async () => {
  const path = `${ana.userId}/cortado.pdf`;
  assert.equal(await code(save(path, "", ana, { size: 10, body: new Blob(["corto"]).stream() })), "500");
  assert.equal((await as(ana).createSignedUrl(path, 60)).error.statusCode, "404");
  assert.equal(await code(save(path, "%PDF-1")), "ok");
});

test("el enlace firmado abre el archivo, entero o por partes, hasta que vence", async () => {
  const path = `${ana.userId}/título (1).pdf`;
  await save(path, "0123456789");
  assert.equal((await as(luis).createSignedUrl(path, 60)).data, null);
  const { signedUrl } = (await as(ana).createSignedUrl(path, 60, { download: "título (1).pdf" })).data;
  const whole = await open(signedUrl);
  assert.equal(whole.status, 200);
  assert.equal(await whole.text(), "0123456789");
  assert.equal(whole.headers.get("x-content-type-options"), "nosniff");
  assert.equal(whole.headers.get("content-disposition"), "attachment; filename*=UTF-8''t%C3%ADtulo%20%281%29.pdf");
  for (const [range, status, text, header] of [
    ["bytes=0-3", 206, "0123", "bytes 0-3/10"], ["bytes=4-", 206, "456789", "bytes 4-9/10"], ["bytes=8-99", 206, "89", "bytes 8-9/10"],
    ["bytes=-3", 206, "789", "bytes 7-9/10"], ["bytes=-99", 206, "0123456789", "bytes 0-9/10"], ["bytes=10-", 416, "", "bytes */10"], ["bytes=5-2", 200, "0123456789", null], ["otra cosa", 200, "0123456789", null],
  ]) {
    const res = await open(signedUrl, range);
    assert.deepEqual([res.status, await res.text(), res.headers.get("content-range")], [status, text, header], range);
    if (status === 206) assert.equal(res.headers.get("content-length"), String(text.length), range);
  }
  const altered = (name, value) => { const url = new URL(signedUrl, "https://x.co"); url.searchParams.set(name, value); return url.href; };
  for (const [name, value] of [["p", `${ana.userId}/subida.pdf`], ["b", "submissions"], ["v", "99999999999"], ["d", "x.html"], ["f", "0".repeat(64)], ["f", ""]]) {
    assert.equal((await open(altered(name, value))).status, 403, name);
  }
  assert.equal((await open((await as(ana).createSignedUrl(path, -1)).data.signedUrl)).status, 403);
  // Sin nombre de descarga, un documento se descarga igual: solo videos, audios e imágenes se abren en la página.
  assert.match((await open((await as(ana).createSignedUrl(path, 60)).data.signedUrl)).headers.get("content-disposition"), /^attachment/);
});

test("borrar quita el archivo y su registro, solo a quien puede", async () => {
  const path = `${ana.userId}/borrar.pdf`;
  await save(path, "%PDF-1");
  assert.deepEqual((await as(luis).remove([path])).data, []);
  const { signedUrl } = (await as(ana).createSignedUrl(path, 60)).data;
  assert.deepEqual((await as(ana).remove([path])).data, [{ name: path }]);
  assert.equal(await store.files.head(`academic-files/${path}`), null);
  assert.equal((await open(signedUrl)).status, 404);
  assert.equal((await as(ana).createSignedUrl(path, 60)).data, null);
  const many = Array.from({ length: 1201 }, (_, n) => `${ana.userId}/muchos-${n}.pdf`);
  assert.equal((await as(SERVER).remove(many)).data.length, 1201);
});

test("los logos los ve cualquiera y los demás archivos no", async () => {
  const path = "00000002-0000-4000-8000-000000000001/logo-1.png";
  const logo = { bucket: "tenant-logos", path, type: "image/png", size: 4, body: bytes("PNG1"), replace: true };
  assert.equal(await code(saveFile(store, logo, ana)), "403");
  assert.equal(await code(saveFile(store, logo, SERVER)), "ok");
  assert.equal(await code(saveFile(store, { ...logo, body: bytes("PNG2") }, SERVER)), "ok");
  const res = await openPublicFile(store.files, "tenant-logos", path);
  assert.deepEqual([res.status, res.headers.get("content-type"), res.headers.get("content-disposition"), await res.text()], [200, "image/png", "inline", "PNG2"]);
  const { publicUrl } = createStorage(store, async () => ana).from("tenant-logos").getPublicUrl(path).data;
  assert.equal(new TextDecoder().decode(await readLogo(store.files, publicUrl)), "PNG2");
  assert.equal(await readLogo(store.files, "/logos/../academic-files/x"), null);
  assert.equal((await openPublicFile(store.files, "academic-files", `${ana.userId}/subida.pdf`)).status, 404);
});

test("solo se aceptan subidas desde el propio sitio", () => {
  const from = (origin, host = "cursos.ejemplo.com") => fromThisSite(new Headers({ "x-forwarded-host": host, ...(origin && { origin }) }));
  assert.equal(from("https://cursos.ejemplo.com"), true);
  for (const origin of ["https://otro.com", "null", null, "https://cursos.ejemplo.com.otro.com"]) assert.equal(from(origin), false, origin);
});
