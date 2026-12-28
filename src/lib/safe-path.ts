const BASE = "http://interno.invalid";

/**
 * Ruta interna segura para volver después de entrar, confirmar o elegir empresa.
 * Se interpreta igual que lo hará el navegador (que trata "\" como "/") y solo vale si sigue en este sitio.
 */
export function safePath(value: unknown, fallback = "/") {
  if (typeof value !== "string" || !value.startsWith("/")) return fallback;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE || url.pathname.startsWith("//")) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}
