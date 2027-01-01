import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { CRON_PATHS, cleanRequest, cronRequest } from "../worker/request.ts";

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
