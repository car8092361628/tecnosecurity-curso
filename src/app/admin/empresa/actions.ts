"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireSuperAdmin } from "@/lib/auth";
import { currentOrigin } from "@/lib/tenant";
import { HOSTNAME, addRedirectUrl, addVercelDomain, cleanDomain, removeRedirectUrl, removeVercelDomain } from "@/lib/domains";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const HEX = /^#[0-9a-fA-F]{6}$/;

function back(path: string, params: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams(params)}`);
}

// ---- Administrador de la empresa ----------------------------------------------------------

export async function updateBranding(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const color_from = str(formData, "color_from");
  const color_to = str(formData, "color_to");
  const cert_prefix = str(formData, "cert_prefix").toUpperCase();
  const logo_url = str(formData, "logo_url");
  if (!HEX.test(color_from) || !HEX.test(color_to)) back("/admin/empresa", { error: "Los colores deben tener el formato #RRGGBB." });
  if (!/^[A-Z0-9]{2,5}$/.test(cert_prefix)) back("/admin/empresa", { error: "El prefijo de los certificados debe tener de 2 a 5 letras o números." });
  if (logo_url && !logo_url.startsWith("/") && !logo_url.startsWith("https://")) back("/admin/empresa", { error: "El logo debe ser un enlace https://" });

  const { error } = await supabase
    .from("tenants")
    .update({
      name: str(formData, "name") || tenant.name,
      hero_title: str(formData, "hero_title"),
      hero_subtitle: str(formData, "hero_subtitle"),
      logo_url: logo_url || null,
      color_from,
      color_to,
      cert_prefix,
    })
    .eq("id", tenant.id);
  if (error) back("/admin/empresa", { error: error.message });
  revalidatePath("/", "layout");
  back("/admin/empresa", { ok: "1" });
}

export async function setMemberRole(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const requested = str(formData, "role");
  const role = requested === "admin" || requested === "instructor" ? requested : "student";
  const { data, error } = await supabase.rpc("set_member_role", {
    p_tenant: tenant.id,
    p_email: str(formData, "email"),
    p_role: role,
  });
  if (error) back("/admin/empresa", { error: /al menos un administrador/.test(error.message) ? "La empresa debe tener al menos un administrador." : "No se pudo cambiar el rol." });
  if (data !== "ok") back("/admin/empresa", { error: String(data) });
  revalidatePath("/admin/empresa");
  back("/admin/empresa", { ok: "1" });
}

export async function removeMember(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const { error } = await supabase.from("memberships").delete().eq("tenant_id", tenant.id).eq("user_id", str(formData, "user_id"));
  if (error) back("/admin/empresa", { error: /al menos un administrador/.test(error.message) ? "La empresa debe tener al menos un administrador." : "No se pudo quitar a la persona." });
  revalidatePath("/admin/empresa");
}

// ---- Superadministrador de la plataforma ----------------------------------------------------

export async function createTenant(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const slug = str(formData, "slug").toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) back("/admin/empresas", { error: "La dirección interna solo puede tener letras minúsculas, números y guiones." });
  const domain = cleanDomain(str(formData, "domain"));
  if (domain && !HOSTNAME.test(domain)) back("/admin/empresas", { error: "Escribe un dominio válido, por ejemplo cursos.empresa.com." });
  const { error } = await supabase.rpc("create_tenant", {
    p_name: str(formData, "name"),
    p_slug: slug,
    p_domain: domain,
    p_admin_email: str(formData, "admin_email"),
  });
  if (error) back("/admin/empresas", { error: error.code === "23505" ? "Ya existe una empresa con esa dirección o dominio." : error.message });
  const problem = domain ? await connectDomain(domain) : null;
  revalidatePath("/admin/empresas");
  back("/admin/empresas", problem ? { ok: slug, error: problem } : { ok: slug });
}

export async function addDomain(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const domain = cleanDomain(str(formData, "domain"));
  if (!HOSTNAME.test(domain)) back("/admin/empresas", { error: "Escribe un dominio válido, por ejemplo cursos.empresa.com." });
  const { error } = await supabase.from("tenant_domains").insert({ domain, tenant_id: str(formData, "tenant_id") });
  if (error) back("/admin/empresas", { error: error.code === "23505" ? "Ese dominio ya está asignado." : error.message });
  const problem = await connectDomain(domain);
  revalidatePath("/admin/empresas");
  if (problem) back("/admin/empresas", { error: problem });
}

export async function removeDomain(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const domain = str(formData, "domain");
  await supabase.from("tenant_domains").delete().eq("domain", domain);
  // Nunca desconectar el dominio de la plataforma principal ni el que se está usando ahora.
  const here = new URL(await currentOrigin()).hostname;
  const site = process.env.NEXT_PUBLIC_SITE_URL ? new URL(process.env.NEXT_PUBLIC_SITE_URL).hostname : "";
  const root = process.env.ROOT_DOMAIN ?? "";
  const bare = (h: string) => h.replace(/^www\./, "");
  const isPlatform = [here, site, root].filter(Boolean).some((h) => bare(h) === bare(domain)) || domain.endsWith(".vercel.app");
  if (!isPlatform) await Promise.all([removeVercelDomain(domain), removeRedirectUrl(domain)]);
  revalidatePath("/admin/empresas");
}

/** Conecta el dominio en Vercel y en las Redirect URLs de Supabase. Devuelve un aviso o null. */
async function connectDomain(domain: string) {
  const [vercelError, supabaseError] = await Promise.all([addVercelDomain(domain), addRedirectUrl(domain)]);
  return [vercelError, supabaseError].filter(Boolean).join(" ") || null;
}

export async function setTenantActive(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  await supabase.from("tenants").update({ active: str(formData, "active") === "1" }).eq("id", str(formData, "tenant_id"));
  revalidatePath("/admin/empresas");
}

const ID_TYPE_VALUES = ["", "RNC", "NIT", "CI", "RUC", "RUT", "CUIT", "RFC", "NIF", "OTRO"];

/** Razón social y documento que salen en los certificados (solo superadministrador). */
export async function updateTenantIdentity(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id_type = str(formData, "id_type").toUpperCase();
  const id_number = str(formData, "id_number").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24);
  const legal_name = str(formData, "legal_name").slice(0, 160);
  if (!ID_TYPE_VALUES.includes(id_type)) back("/admin/empresas", { error: "Tipo de documento no válido." });
  const { error } = await supabase
    .from("tenants")
    .update({ legal_name, id_type: id_number ? id_type || "OTRO" : "", id_number })
    .eq("id", str(formData, "tenant_id"));
  if (error) back("/admin/empresas", { error: "No se pudo guardar la identificación. ¿Ejecutaste supabase/certificado-empresa.sql?" });
  revalidatePath("/admin/empresas");
}
