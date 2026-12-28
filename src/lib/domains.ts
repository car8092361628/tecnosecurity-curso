/**
 * Conecta el dominio propio de una empresa sin pasos manuales:
 * - Vercel: agrega o quita el dominio del proyecto (VERCEL_API_TOKEN, VERCEL_PROJECT_ID y, si el
 *   proyecto es de un equipo, VERCEL_TEAM_ID).
 * - Supabase Auth: agrega o quita https://<dominio>/** de las Redirect URLs (SUPABASE_ACCESS_TOKEN).
 * Cada parte es opcional: sin su variable, el panel muestra el paso para hacerlo a mano.
 */

const VERCEL_API = "https://api.vercel.com";
const SUPABASE_API = "https://api.supabase.com";

export const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function cleanDomain(value: string) {
  return value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
}

export function vercelConfigured() {
  return Boolean(process.env.VERCEL_API_TOKEN && process.env.VERCEL_PROJECT_ID);
}

export function supabaseAuthConfigured() {
  return Boolean(process.env.SUPABASE_ACCESS_TOKEN && supabaseRef());
}

function supabaseRef() {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0] || null;
  } catch {
    return null;
  }
}

function vercelUrl(path: string) {
  const team = process.env.VERCEL_TEAM_ID;
  return `${VERCEL_API}${path}${team ? `${path.includes("?") ? "&" : "?"}teamId=${encodeURIComponent(team)}` : ""}`;
}

async function vercel(path: string, init?: RequestInit) {
  return fetch(vercelUrl(path), {
    ...init,
    headers: { Authorization: `Bearer ${process.env.VERCEL_API_TOKEN}`, "Content-Type": "application/json", ...init?.headers },
    cache: "no-store",
  });
}

/** Agrega el dominio al proyecto de Vercel. Devuelve un mensaje de error o null. */
export async function addVercelDomain(domain: string): Promise<string | null> {
  if (!vercelConfigured()) return null;
  const project = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  const res = await vercel(`/v10/projects/${project}/domains`, { method: "POST", body: JSON.stringify({ name: domain }) });
  if (res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
  // Si ya estaba en este mismo proyecto, no es un error.
  const existing = await vercel(`/v9/projects/${project}/domains/${encodeURIComponent(domain)}`);
  if (existing.ok) return null;
  if (body.error?.code === "domain_already_in_use" || res.status === 409) {
    return "Ese dominio ya está conectado a otro proyecto de Vercel. La empresa debe quitarlo de allí primero.";
  }
  return `Vercel no aceptó el dominio: ${body.error?.message ?? res.statusText}`;
}

export async function removeVercelDomain(domain: string) {
  if (!vercelConfigured()) return;
  const project = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  await vercel(`/v9/projects/${project}/domains/${encodeURIComponent(domain)}`, { method: "DELETE" }).catch(() => null);
}

export type DomainStatus = {
  ready: boolean;
  /** Registro para un subdominio (cursos.empresa.com). */
  cname: string;
  /** Registro para un dominio raíz (empresa.com). */
  ipv4: string;
  /** TXT que Vercel pide cuando el dominio estuvo en otra cuenta. */
  verification: { type: string; domain: string; value: string }[];
};

/** Estado del DNS del dominio según Vercel, o null si no se puede consultar. */
export async function vercelDomainStatus(domain: string): Promise<DomainStatus | null> {
  if (!vercelConfigured()) return null;
  const project = encodeURIComponent(process.env.VERCEL_PROJECT_ID!);
  try {
    const [cfgRes, prjRes] = await Promise.all([
      vercel(`/v6/domains/${encodeURIComponent(domain)}/config?projectIdOrName=${project}`),
      vercel(`/v9/projects/${project}/domains/${encodeURIComponent(domain)}`),
    ]);
    if (!cfgRes.ok) return null;
    const cfg = (await cfgRes.json()) as {
      misconfigured?: boolean;
      recommendedCNAME?: { rank: number; value: string }[];
      recommendedIPv4?: { rank: number; value: string[] | string }[];
    };
    const prj = prjRes.ok ? ((await prjRes.json()) as { verified?: boolean; verification?: DomainStatus["verification"] }) : {};
    const cname = (cfg.recommendedCNAME?.[0]?.value ?? "cname.vercel-dns.com.").replace(/\.$/, "");
    const ip = cfg.recommendedIPv4?.[0]?.value;
    return {
      ready: cfg.misconfigured === false && prj.verified !== false,
      cname,
      ipv4: (Array.isArray(ip) ? ip[0] : ip) ?? "76.76.21.21",
      verification: prj.verified === false ? prj.verification ?? [] : [],
    };
  } catch {
    return null;
  }
}

async function updateRedirectUrls(change: (urls: string[]) => string[]): Promise<string | null> {
  if (!supabaseAuthConfigured()) return null;
  const url = `${SUPABASE_API}/v1/projects/${supabaseRef()}/config/auth`;
  const headers = { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, "Content-Type": "application/json" };
  try {
    const res = await fetch(url, { headers, cache: "no-store" });
    if (!res.ok) return "No se pudieron leer las Redirect URLs de Supabase.";
    const current = ((await res.json()) as { uri_allow_list?: string | null }).uri_allow_list ?? "";
    const before = current.split(",").map((s) => s.trim()).filter(Boolean);
    const after = change(before);
    if (after.join(",") === before.join(",")) return null;
    const patch = await fetch(url, { method: "PATCH", headers, body: JSON.stringify({ uri_allow_list: after.join(",") }), cache: "no-store" });
    return patch.ok ? null : "Supabase no aceptó el cambio de Redirect URLs.";
  } catch {
    return "No se pudo conectar con Supabase para las Redirect URLs.";
  }
}

export function addRedirectUrl(domain: string) {
  const entry = `https://${domain}/**`;
  return updateRedirectUrls((urls) => (urls.includes(entry) ? urls : [...urls, entry]));
}

export function removeRedirectUrl(domain: string) {
  const entry = `https://${domain}/**`;
  return updateRedirectUrls((urls) => urls.filter((u) => u !== entry));
}
