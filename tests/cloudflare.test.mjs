import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { secretNames } from "../worker/claves.ts";
import { CRON_PATHS, cleanRequest, cronRequest, hideFromSearch } from "../worker/request.ts";

test("en Cloudflare, el visitante no puede hacerse pasar por otra dirección", async () => {
  const sent = new Request("https://tecnocorpacademy.com/login", {
    method: "POST",
    body: "correo=a",
    headers: { "x-forwarded-host": "otra-empresa.com", "x-forwarded-proto": "http", "x-vercel-ip-country": "FR", "cf-ipcountry": "DO", cookie: "a=1" },
  });
  const r = cleanRequest(sent);
  assert.equal(r.headers.get("x-forwarded-host"), "tecnocorpacademy.com");
  assert.equal(r.headers.get("x-forwarded-proto"), "https");
  assert.equal(r.headers.get("x-vercel-ip-country"), null);
  assert.equal(r.headers.get("cf-ipcountry"), "DO");
  assert.equal(r.headers.get("cookie"), "a=1");
  assert.equal(r.method, "POST");
  assert.equal(await r.text(), "correo=a");
});

test("las tareas diarias son las mismas en Vercel y en Cloudflare", () => {
  const { schedules } = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const vercel = Object.fromEntries(Object.values(schedules).map((s) => [s.schedule, s.path]));
  assert.deepEqual(CRON_PATHS, vercel);
  const config = readFileSync(new URL("../cloudflare.config.ts", import.meta.url), "utf8");
  const declared = [...config.matchAll(/schedule: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(declared.sort(), Object.keys(CRON_PATHS).sort());
});

test("una tarea lleva su clave y no corre sin ella", () => {
  const r = cronRequest("0 9 * * *", "https://ejemplo.com", "clave");
  assert.equal(r.url, "https://ejemplo.com/api/cron/pagos");
  assert.equal(r.headers.get("authorization"), "Bearer clave");
  assert.throws(() => cronRequest("0 9 * * *", undefined, undefined), /CRON_SECRET/);
  assert.throws(() => cronRequest("* * * * *", undefined, "clave"), /No hay una tarea/);
});

test("el ensayo solo lleva las claves elegidas: sin ellas no envía correos, no cobra ni toca los videos", () => {
  assert.deepEqual(secretNames({ d1: true, rehearsal: true }), ["AUTH_SECRET"]);
  assert.deepEqual(secretNames({ d1: true, rehearsal: true, extra: " GOOGLE_CLIENT_ID, AUTH_SECRET," }), ["AUTH_SECRET", "GOOGLE_CLIENT_ID"]);
  assert.throws(() => secretNames({ d1: true, rehearsal: true, extra: "OTRA" }), /OTRA/);
  assert.throws(() => secretNames({ d1: false, rehearsal: true }), /DATA_BACKEND=d1/);
});

test("el sitio definitivo declara todas las claves que usa el código, y la de Supabase solo si sigue en Supabase", () => {
  const all = secretNames({ d1: true, rehearsal: false });
  for (const name of ["AUTH_SECRET", "CRON_SECRET", "PAYPAL_CLIENT_SECRET", "RESEND_API_KEY", "BUNNY_STREAM_TOKEN_KEY"]) assert.ok(all.includes(name), name);
  assert.ok(!all.includes("SUPABASE_SERVICE_ROLE_KEY"));
  assert.ok(secretNames({ d1: false, rehearsal: false }).includes("SUPABASE_SERVICE_ROLE_KEY"));
});

test("la copia de ensayo pide no aparecer en buscadores y conserva la respuesta", async () => {
  const sent = new Response("hola", { status: 404, headers: { "content-type": "text/plain" } });
  sent.headers.append("set-cookie", "a=1");
  sent.headers.append("set-cookie", "b=2");
  const r = hideFromSearch(sent);
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.deepEqual([r.status, r.headers.getSetCookie(), await r.text()], [404, ["a=1", "b=2"], "hola"]);
});
