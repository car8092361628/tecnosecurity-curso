/** La petición sale de una página de este mismo sitio y no de otra que aproveche la sesión de quien la visita. */
export function fromThisSite(headers: Headers): boolean {
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  return !!origin && !!host && URL.canParse(origin) && new URL(origin).host === host;
}
