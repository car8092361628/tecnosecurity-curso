"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireSuperAdmin } from "@/lib/auth";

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
  const { error } = await supabase.rpc("create_tenant", {
    p_name: str(formData, "name"),
    p_slug: slug,
    p_domain: str(formData, "domain").toLowerCase(),
    p_admin_email: str(formData, "admin_email"),
  });
  if (error) back("/admin/empresas", { error: error.code === "23505" ? "Ya existe una empresa con esa dirección o dominio." : error.message });
  revalidatePath("/admin/empresas");
  back("/admin/empresas", { ok: slug });
}

export async function addDomain(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const domain = str(formData, "domain").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const { error } = await supabase.from("tenant_domains").insert({ domain, tenant_id: str(formData, "tenant_id") });
  if (error) back("/admin/empresas", { error: error.code === "23505" ? "Ese dominio ya está asignado." : error.message });
  revalidatePath("/admin/empresas");
}

export async function removeDomain(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  await supabase.from("tenant_domains").delete().eq("domain", str(formData, "domain"));
  revalidatePath("/admin/empresas");
}

export async function setTenantActive(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  await supabase.from("tenants").update({ active: str(formData, "active") === "1" }).eq("id", str(formData, "tenant_id"));
  revalidatePath("/admin/empresas");
}
