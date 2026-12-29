// node --experimental-strip-types --test tests/*.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { contentSecurityPolicy } from "../src/lib/csp.ts";
import { contentMatchesName, fileHref } from "../src/lib/file-check.ts";
import { RETENTION } from "../src/lib/retencion.ts";

const bytes = (...parts) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));

test("el contenido del archivo debe corresponder a su nombre", () => {
  const good = {
    "a.pdf": bytes("%PDF-1.7"), "a.png": bytes([0x89], "PNG\r\n", [0x1a], "\n"), "A.JPG": bytes([0xff, 0xd8, 0xff, 0xe0]), "a.webp": bytes("RIFF", [1, 2, 3, 4], "WEBPVP8 "),
    "a.mp4": bytes([0, 0, 0, 24], "ftypisom"), "a.webm": bytes([0x1a, 0x45, 0xdf, 0xa3]), "a.mp3": bytes("ID3"), "a.docx": bytes("PK", [3, 4]), "a.zip": bytes("PK", [3, 4]), "a.txt": bytes("hola"),
  };
  for (const [name, head] of Object.entries(good)) assert.equal(contentMatchesName(name, head), true, name);
  const exe = bytes("MZ", [0x90, 0, 3, 0]);
  const html = bytes("<!DOCTYPE html><script>");
  for (const name of Object.keys(good)) assert.equal(contentMatchesName(name, exe), false, `programa como ${name}`);
  for (const name of ["a.pdf", "a.png", "a.jpg", "a.docx", "a.mp4"]) assert.equal(contentMatchesName(name, html), false, `página como ${name}`);
  for (const name of ["a.exe", "a.html", "a.svg", "a.pdf.exe", "sin-extension", ""]) assert.equal(contentMatchesName(name, good["a.pdf"]), false, name);
  assert.equal(contentMatchesName("a.txt", new Uint8Array()), false, "vacío");
});

test("el enlace de descarga no deja salir de la ruta", () => {
  assert.equal(fileHref("submissions", "a/b c&b=otro.pdf"), "/api/archivo?b=submissions&p=a%2Fb+c%26b%3Dotro.pdf");
});

test("la política de contenido solo deja correr scripts con el código de la visita", () => {
  const csp = contentSecurityPolicy("abc123", { supabaseUrl: "https://ejemplo.supabase.co/" });
  const rule = (name) => csp.split("; ").find((r) => r.startsWith(`${name} `));
  assert.match(rule("script-src"), /'nonce-abc123' 'strict-dynamic'/);
  assert.doesNotMatch(rule("script-src"), /unsafe/);
  assert.match(rule("connect-src"), /https:\/\/ejemplo\.supabase\.co wss:\/\/ejemplo\.supabase\.co/);
  assert.match(rule("frame-src"), /paypal\.com/);
  assert.doesNotMatch(csp, /vercel\.live|undefined/);
  assert.equal(rule("object-src"), "object-src 'none'");
});

test("los plazos de los documentos son razonables", () => {
  assert.ok(RETENTION.openDays >= 30 && RETENTION.approvedDays >= RETENTION.openDays);
});
