import { bindings, defineConfig, defineWorker, triggers } from "cf/config";
import { secretNames } from "./worker/claves.ts";

const d1 = process.env.DATA_BACKEND === "d1";
// ENSAYO=1: copia de prueba del sitio. No ejecuta tareas diarias, pide no salir en buscadores y usa solo las claves elegidas.
const rehearsal = process.env.ENSAYO === "1";
const secrets = secretNames({ d1, rehearsal, extra: process.env.CLAVES_CARGADAS });
const optionalText = ["ROOT_DOMAIN", "DEFAULT_TENANT_SLUG"].filter((name) => process.env[name]);

export default defineConfig({
  worker: defineWorker({
    name: "tecnosecurity-curso",
    entrypoint: "./worker/index.ts",
    compatibilityDate: "2026-12-31",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    // Las mismas tareas diarias de vercel.json (UTC). Las rutas están en worker/request.ts.
    triggers: rehearsal ? [] : [triggers.scheduled({ schedule: "0 9 * * *" }), triggers.scheduled({ schedule: "0 10 * * *" })],
    env: {
      ASSETS: bindings.assets(),
      // Base de datos nueva. El sitio la usa solo si se compila con DATA_BACKEND=d1; si no, sigue en Supabase.
      DB: bindings.d1({ id: "7c2864be-3726-4281-b239-466a7c29f4fd", name: "tecnosecurity-curso" }),
      // Archivos (almacén R2), también solo con DATA_BACKEND=d1.
      FILES: bindings.r2({ name: "tecnosecurity-archivos" }),
      DATA_BACKEND: bindings.text(d1 ? "d1" : "supabase"),
      ENSAYO: bindings.text(rehearsal ? "1" : ""),
      ...Object.fromEntries(optionalText.map((name) => [name, bindings.text(process.env[name]!)])),
      // Claves privadas: se cargan en Cloudflare, nunca aquí. Una clave sin declarar no llega a process.env en las pruebas locales.
      // La lista está en worker/claves.ts; Cloudflare no publica el sitio si falta alguna.
      ...Object.fromEntries(secrets.map((name) => [name, bindings.secret()])),
    },
  }),
});
