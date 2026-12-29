import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Tenant = {
  id: string;
  slug: string;
  name: string;
  hero_title: string;
  hero_subtitle: string;
  logo_url: string | null;
  color_from: string;
  color_to: string;
  cert_prefix: string;
  active: boolean;
};

const TENANT_FIELDS =
  "id, slug, name, hero_title, hero_subtitle, logo_url, color_from, color_to, cert_prefix, active";

/** Cookie con la empresa elegida en /e/[slug], para entrar a su sitio sin dominio propio. */
export const SITE_COOKIE = "ts_sitio";

// Empresa que se muestra cuando la dirección no corresponde a ninguna otra (localhost, vistas previas, etc.)
export const DEFAULT_TENANT_SLUG = process.env.DEFAULT_TENANT_SLUG || "tecnosecurity";

const FALLBACK: Tenant = {
  id: "",
  slug: DEFAULT_TENANT_SLUG,
  name: "TecnoSecurity",
  hero_title: "Aprende habilidades que las empresas necesitan, con un certificado que se puede comprobar.",
  hero_subtitle: "Lecciones prácticas, clases en vivo y certificados con código QR verificable.",
  logo_url: "/logo.png",
  color_from: "#0466b1",
  color_to: "#019a40",
  cert_prefix: "TS",
  active: true,
};

/** Dirección pública del sitio que se está visitando, por ejemplo https://cursos.acme.com */
export const currentOrigin = cache(async () => {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) {
    const url = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
    return url.replace(/\/$/, "");
  }
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto.split(",")[0]}://${host.split(",")[0].trim()}`;
});

async function currentHost() {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
  return host.toLowerCase().replace(/:\d+$/, "");
}

/**
 * Empresa del sitio que se está visitando. Se busca así:
 * 1. Dominio registrado en tenant_domains (cursos.acme.com, acme-cursos.vercel.app…)
 * 2. Subdominio de ROOT_DOMAIN (acme.tudominio.com → empresa "acme")
 * 3. Empresa elegida con /e/[slug] (cookie), para empresas que aún no tienen dominio
 * 4. Si no coincide nada, la empresa principal (DEFAULT_TENANT_SLUG)
 */
export const getTenant = cache(async (): Promise<Tenant> => {
  const supabase = await createClient();
  const host = await currentHost();

  if (host) {
    const { data: byDomain } = await supabase
      .from("tenant_domains")
      .select(`tenants(${TENANT_FIELDS})`)
      .eq("domain", host)
      .maybeSingle();
    const found = (byDomain?.tenants ?? null) as unknown as Tenant | null;
    if (found) {
      if (!found.active) notFound();
      return found;
    }

    const root = process.env.ROOT_DOMAIN?.toLowerCase();
    if (root && host.endsWith(`.${root}`)) {
      const sub = host.slice(0, -(root.length + 1));
      if (sub && sub !== "www" && !sub.includes(".")) {
        const { data } = await supabase.from("tenants").select(TENANT_FIELDS).eq("slug", sub).maybeSingle<Tenant>();
        if (data?.active) return data;
        notFound();
      }
    }
  }

  const chosen = (await cookies()).get(SITE_COOKIE)?.value;
  if (chosen && chosen !== DEFAULT_TENANT_SLUG && /^[a-z0-9-]+$/.test(chosen)) {
    const { data } = await supabase.from("tenants").select(TENANT_FIELDS).eq("slug", chosen).maybeSingle<Tenant>();
    if (data?.active) return data;
  }

  const { data } = await supabase
    .from("tenants")
    .select(TENANT_FIELDS)
    .eq("slug", DEFAULT_TENANT_SLUG)
    .maybeSingle<Tenant>();
  // Si aún no se ejecutó supabase/multiempresa.sql, el sitio sigue mostrándose con la marca por defecto.
  return data ?? FALLBACK;
});

/** Enlace que abre el sitio de una empresa (y, opcionalmente, una página dentro de él). */
export function siteLink(slug: string, next = "/") {
  return `/e/${slug}${next === "/" ? "" : `?next=${encodeURIComponent(next)}`}`;
}

/**
 * Enlace público de verificación de un certificado (QR del PDF, LinkedIn).
 * Si la empresa se abrió con su dominio propio o su subdominio, basta /verificar/CODIGO.
 * Si no (empresa sin dominio, vista con /e/<slug>), el enlace pasa por /e/<slug> para que
 * quien lo abra sin la cookie del sitio llegue a la empresa correcta.
 */
export async function publicVerifyUrl(tenant: Pick<Tenant, "id" | "slug">, code: string) {
  const origin = await currentOrigin();
  const path = `/verificar/${encodeURIComponent(code)}`;
  if (tenant.slug === DEFAULT_TENANT_SLUG) return `${origin}${path}`;
  const host = await currentHost();
  const root = process.env.ROOT_DOMAIN?.toLowerCase();
  if (host && root && host === `${tenant.slug}.${root}`) return `${origin}${path}`;
  if (host) {
    const supabase = await createClient();
    const { data } = await supabase
      .from("tenant_domains")
      .select("tenant_id")
      .eq("domain", host)
      .eq("tenant_id", tenant.id)
      .maybeSingle();
    if (data) return `${origin}${path}`;
  }
  return `${origin}${siteLink(tenant.slug, path)}`;
}

export type TenantIdentity = { legal_name: string; id_type: string; id_number: string };

/** Razón social y documento de la empresa que emitió un certificado (vacío si aún no se cargan). */
export async function certificateIssuer(tenantId: string, code: string): Promise<TenantIdentity | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("certificate_issuer", { p_code: code, p_tenant: tenantId })
    .maybeSingle<TenantIdentity>();
  if (error || !data || !data.id_number) return null;
  return data;
}

/** "RNC 101234567" o "Razón Social S.R.L. · RNC 101234567". */
export function identityLabel(id: TenantIdentity | null, withName = false) {
  if (!id) return "";
  const doc = `${id.id_type || "ID"} ${id.id_number}`;
  return withName && id.legal_name ? `${id.legal_name} · ${doc}` : doc;
}
