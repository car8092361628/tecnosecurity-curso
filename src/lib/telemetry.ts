import { createBrowserSupabase, ownBackend } from "@/lib/supabase/browser";

// Registro de visitas y errores desde el navegador. Solo se guarda la ruta (sin parámetros), el sitio de
// origen, el tipo de dispositivo y un identificador anónimo del navegador; nunca correos ni contraseñas.

let tenantId: string | null = null;
let sentErrors = 0;
const seenErrors = new Set<string>();
let firstView = true;

export function setTelemetryTenant(id: string | null) {
  tenantId = id || null;
}

function enabled() {
  return ownBackend || Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

function deviceType() {
  const ua = navigator.userAgent;
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "tableta";
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return "movil";
  return "escritorio";
}

function visitorId() {
  try {
    let id = localStorage.getItem("ts_vid");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("ts_vid", id);
    }
    return id;
  } catch {
    return null;
  }
}

/** Sitio desde el que llegó la persona (solo el dominio y solo en la primera página que abre). */
function externalReferrer() {
  if (!firstView) return null;
  firstView = false;
  try {
    const host = document.referrer ? new URL(document.referrer).hostname : "";
    return host && host !== location.hostname ? host.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
}

export function trackView(path: string) {
  if (!enabled()) return;
  const referrer = externalReferrer();
  // El panel de administración no cuenta como tráfico del sitio.
  if (path.startsWith("/admin")) return;
  createBrowserSupabase()
    .rpc("track_view", { p_tenant: tenantId, p_path: path, p_referrer: referrer, p_device: deviceType(), p_visitor: visitorId() })
    .then(() => undefined, () => undefined);
}

/** Envía un error del navegador. Como máximo 10 por página y sin repetir el mismo mensaje. */
export function reportError(message: string, extra: { stack?: string; digest?: string } = {}) {
  if (!enabled() || !message) return;
  const key = `${message}|${location.pathname}`;
  if (seenErrors.has(key) || sentErrors >= 10) return;
  seenErrors.add(key);
  sentErrors += 1;
  createBrowserSupabase()
    .rpc("log_error", {
      p_tenant: tenantId,
      p_source: "navegador",
      p_message: message,
      p_digest: extra.digest ?? null,
      p_path: location.pathname,
      p_stack: extra.stack ?? null,
      p_user_agent: navigator.userAgent,
    })
    .then(() => undefined, () => undefined);
}

export function describeError(error: unknown) {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack };
  return { message: typeof error === "string" ? error : JSON.stringify(error) ?? "Error desconocido", stack: undefined };
}
