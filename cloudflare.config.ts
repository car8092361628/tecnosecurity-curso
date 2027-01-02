import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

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
    triggers: [triggers.scheduled({ schedule: "0 9 * * *" }), triggers.scheduled({ schedule: "0 10 * * *" })],
    env: {
      ASSETS: bindings.assets(),
      // Base de datos nueva. El sitio la usa solo si se compila con DATA_BACKEND=d1; si no, sigue en Supabase.
      DB: bindings.d1({ name: "tecnosecurity-curso" }),
      // Archivos (almacén R2), también solo con DATA_BACKEND=d1.
      FILES: bindings.r2({ name: "tecnosecurity-archivos" }),
      DATA_BACKEND: bindings.text(process.env.DATA_BACKEND === "d1" ? "d1" : "supabase"),
      // Claves privadas: se cargan en Cloudflare, nunca aquí. Una clave sin declarar no llega a process.env en las pruebas locales.
      SUPABASE_SERVICE_ROLE_KEY: bindings.secret(),
      // Cuentas en D1: AUTH_SECRET firma las sesiones y los enlaces de archivos (32 letras o más) y las de Google encienden su botón.
      AUTH_SECRET: bindings.secret(),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      CRON_SECRET: bindings.secret(),
      PAYPAL_ENV: bindings.secret(),
      PAYPAL_CLIENT_ID: bindings.secret(),
      PAYPAL_CLIENT_SECRET: bindings.secret(),
      PAYPAL_WEBHOOK_ID: bindings.secret(),
      RESEND_API_KEY: bindings.secret(),
      EMAIL_FROM: bindings.secret(),
    },
  }),
});
