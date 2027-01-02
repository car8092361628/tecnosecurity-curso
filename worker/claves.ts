const ACCOUNTS = ["AUTH_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
const SERVICES = [
  "CRON_SECRET",
  "PAYPAL_ENV",
  "PAYPAL_CLIENT_ID",
  "PAYPAL_CLIENT_SECRET",
  "PAYPAL_WEBHOOK_ID",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "BUNNY_STREAM_LIBRARY_ID",
  "BUNNY_STREAM_API_KEY",
  "BUNNY_STREAM_TOKEN_KEY",
];

/** Las claves del sitio, sin la de las sesiones, que aparecen en la lista que entrega Cloudflare. */
export const loadedSecrets = (list: string): string[] => [...ACCOUNTS, ...SERVICES].filter((name) => name !== "AUTH_SECRET" && list.includes(`"${name}"`));

/**
 * Claves privadas que Cloudflare exige para publicar el sitio. En el ensayo solo se pide la que firma las sesiones:
 * sin las demás, la copia no puede enviar correos, cobrar ni tocar los videos reales. `extra` agrega las que se
 * quieran probar, separadas por comas.
 */
export function secretNames({ d1, rehearsal, extra = "" }: { d1: boolean; rehearsal: boolean; extra?: string }): string[] {
  if (rehearsal && !d1) throw new Error("El ensayo (ENSAYO=1) solo funciona con DATA_BACKEND=d1");
  if (!rehearsal) return [...ACCOUNTS, ...SERVICES, ...(d1 ? [] : ["SUPABASE_SERVICE_ROLE_KEY"])];
  const wanted = extra.split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = wanted.filter((name) => ![...ACCOUNTS, ...SERVICES].includes(name));
  if (unknown.length) throw new Error(`CLAVES_ENSAYO tiene nombres desconocidos: ${unknown.join(", ")}`);
  return [...new Set(["AUTH_SECRET", ...wanted])];
}
