const ACCOUNTS = ["AUTH_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
const SERVICES = [
  "CRON_SECRET",
  "PAYPAL_CLIENT_ID",
  "PAYPAL_CLIENT_SECRET",
  "PAYPAL_WEBHOOK_ID",
  "RESEND_API_KEY",
  "EMAIL_FROM",
];
/** El sitio funciona sin ellas: PayPal queda en modo de prueba (Sandbox) y no se pueden subir videos protegidos. */
const OPTIONAL = ["PAYPAL_ENV", "BUNNY_STREAM_LIBRARY_ID", "BUNNY_STREAM_API_KEY", "BUNNY_STREAM_TOKEN_KEY"];
const ALL = [...ACCOUNTS, ...SERVICES, ...OPTIONAL];

/** Las claves del sitio, sin la de las sesiones, que aparecen en la lista que entrega Cloudflare. */
export const loadedSecrets = (list: string): string[] => ALL.filter((name) => name !== "AUTH_SECRET" && list.includes(`"${name}"`));

/**
 * Claves privadas que Cloudflare exige para publicar el sitio. En el ensayo solo se pide la que firma las sesiones:
 * sin las demás, la copia no puede enviar correos, cobrar ni tocar los videos reales. `extra` son las que ya están
 * cargadas en Cloudflare, separadas por comas: en el ensayo se agregan todas y en el sitio definitivo, las opcionales.
 */
export function secretNames({ d1, rehearsal, extra = "" }: { d1: boolean; rehearsal: boolean; extra?: string }): string[] {
  if (rehearsal && !d1) throw new Error("El ensayo (ENSAYO=1) solo funciona con DATA_BACKEND=d1");
  const wanted = extra.split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = wanted.filter((name) => !ALL.includes(name));
  if (unknown.length) throw new Error(`CLAVES_CARGADAS tiene nombres desconocidos: ${unknown.join(", ")}`);
  if (!rehearsal) return [...ACCOUNTS, ...SERVICES, ...OPTIONAL.filter((name) => wanted.includes(name)), ...(d1 ? [] : ["SUPABASE_SERVICE_ROLE_KEY"])];
  return [...new Set(["AUTH_SECRET", ...wanted])];
}
