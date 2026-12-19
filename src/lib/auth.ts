import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getTenant } from "@/lib/tenant";

export type Profile = {
  id: string;
  first_name: string;
  last_name: string;
  is_super_admin: boolean;
};

export type Role = "admin" | "student" | null;

export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const tenant = await getTenant();
  if (!user) return { supabase, tenant, user: null, profile: null as Profile | null, role: null as Role, isTenantAdmin: false };

  const [{ data: profile }, { data: membership }] = await Promise.all([
    supabase.from("profiles").select("id, first_name, last_name, is_super_admin").eq("id", user.id).maybeSingle<Profile>(),
    supabase.from("memberships").select("role").eq("user_id", user.id).eq("tenant_id", tenant.id).maybeSingle<{ role: "admin" | "student" }>(),
  ]);
  // Quien ya tiene cuenta y entra al sitio de otra empresa queda inscrito como alumno de ella.
  if (!membership && tenant.id && !profile?.is_super_admin) await supabase.rpc("join_tenant", { p_tenant: tenant.id });
  const role: Role = membership?.role ?? (tenant.id ? "student" : null);
  const isTenantAdmin = role === "admin" || Boolean(profile?.is_super_admin);
  return { supabase, tenant, user, profile, role, isTenantAdmin };
});

export async function requireUser(next = "/") {
  const ctx = await getCurrentUser();
  if (!ctx.user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return ctx as typeof ctx & { user: NonNullable<typeof ctx.user> };
}

/** Administrador de la empresa del sitio actual (o superadministrador). */
export async function requireAdmin() {
  const ctx = await requireUser("/admin");
  if (!ctx.isTenantAdmin) redirect("/");
  return ctx;
}

/** Superadministrador de toda la plataforma (el dueño de la plataforma). */
export async function requireSuperAdmin() {
  const ctx = await requireUser("/admin/empresas");
  if (!ctx.profile?.is_super_admin) redirect("/");
  return ctx;
}
