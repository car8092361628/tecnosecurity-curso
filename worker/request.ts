/** Tareas diarias (hora UTC). Deben coincidir con los horarios de cloudflare.config.ts y vercel.json. */
export const CRON_PATHS: Record<string, string> = {
  "0 9 * * *": "/api/cron/pagos",
  "0 10 * * *": "/api/cron/documentos",
};

/**
 * En Vercel, la plataforma escribe x-forwarded-host. En Cloudflare llega tal como lo mande el visitante, y el
 * sitio lo usa para saber qué empresa mostrar y armar los enlaces de los correos: aquí se reemplaza por el real.
 */
export function cleanRequest(request: Request): Request {
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete("x-vercel-ip-country");
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));
  return new Request(request, { headers });
}

export function cronRequest(cron: string, siteUrl: string | undefined, secret: string | undefined): Request {
  const path = CRON_PATHS[cron];
  if (!path) throw new Error(`No hay una tarea para el horario ${cron}`);
  if (!secret) throw new Error("Falta CRON_SECRET");
  return new Request(new URL(path, siteUrl || "https://tecnocorpacademy.com"), { headers: { authorization: `Bearer ${secret}` } });
}

/** Con "www." se pasa a la dirección principal. En Vercel lo hace su panel. */
export function mainAddress(request: Request, siteUrl: string | undefined): Response | null {
  const url = new URL(request.url);
  const main = siteUrl && new URL(siteUrl).hostname;
  if (!main || url.hostname !== `www.${main}`) return null;
  // Solo cambia el dominio: armar la dirección con la ruta dejaría pasar "//otro-sitio.com".
  url.hostname = main;
  return Response.redirect(url.href, 308);
}

/** La dirección de pruebas (workers.dev) sigue abierta aunque el sitio ya tenga su dominio. */
export const isTestAddress = (request: Request) => new URL(request.url).hostname.endsWith(".workers.dev");

/** La copia de ensayo no debe aparecer en Google junto al sitio verdadero. */
export function hideFromSearch(res: Response): Response {
  const copy = new Response(res.body, res);
  copy.headers.set("X-Robots-Tag", "noindex, nofollow");
  return copy;
}
