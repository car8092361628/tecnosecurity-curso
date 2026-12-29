/**
 * Política de contenido (CSP): qué puede cargar una página. Cada visita lleva un código de un solo uso (nonce);
 * un script que no lo tenga no se ejecuta, aunque alguien consiga escribirlo dentro de una página.
 * Si agregas un servicio externo (video, pagos, analítica), súmalo aquí o el navegador lo bloqueará.
 */
const PAYPAL = "https://*.paypal.com https://*.paypalobjects.com https://*.venmo.com";
const VIDEO = "https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://player.mediadelivery.net";

export function contentSecurityPolicy(nonce: string, { supabaseUrl = "", dev = false, preview = false } = {}) {
  const supabase = supabaseUrl ? new URL(supabaseUrl).origin : "";
  // La barra de comentarios de Vercel solo aparece en las vistas previas.
  const toolbar = preview ? "https://vercel.live" : "";
  const rules: Record<string, string> = {
    "default-src": "'self'",
    "script-src": `'self' 'nonce-${nonce}' 'strict-dynamic' ${PAYPAL} https://www.youtube.com ${dev ? "'unsafe-eval'" : ""}`,
    "style-src": "'self' 'unsafe-inline'",
    // Las portadas y las imágenes de las lecciones pueden venir de cualquier sitio con https.
    "img-src": "'self' data: blob: https:",
    "font-src": "'self' data:",
    "media-src": `'self' blob: ${supabase}`,
    "connect-src": `'self' ${supabase} ${supabase.replace(/^http/, "ws")} https://video.bunnycdn.com ${PAYPAL} ${toolbar} ${dev ? "ws:" : ""}`,
    "frame-src": `'self' ${VIDEO} ${PAYPAL} ${toolbar}`,
    "form-action": `'self' ${supabase} https://accounts.google.com https://appleid.apple.com`,
    "frame-ancestors": "'self'",
    "base-uri": "'self'",
    "object-src": "'none'",
  };
  return Object.entries(rules).map(([k, v]) => `${k} ${v.replace(/\s+/g, " ").trim()}`).join("; ");
}
