import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_TENANT_SLUG, getTenant } from "@/lib/tenant";
import { mfaState } from "@/lib/mfa";

export type Profile = {
  id: string;
  first_name: string;
  last_name: string;
  is_super_admin: boolean;
};

export type Role = "admin" | "instructor" | "student" | null;

export const getCurrentUser = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const tenant = await getTenant();
  if (!user) return { supabase, tenant, user: null, profile: null as Profile | null, role: null as Role, isTenantAdmin: false, isMember: false };

  const [{ data: profile }, { data: membership }] = await Promise.all([
    supabase.from("profiles").select("id, first_name, last_name, is_super_admin").eq("id", user.id).maybeSingle<Profile>(),
    supabase.from("memberships").select("role").eq("user_id", user.id).eq("tenant_id", tenant.id).maybeSingle<{ role: "admin" | "instructor" | "student" }>(),
  ]);
  // Solo la academia pública tiene registro libre: quien entra con su cuenta queda como alumno.
  // Las demás empresas son por invitación (ver InvitationBar y Mi cuenta).
  const openSignup = tenant.slug === DEFAULT_TENANT_SLUG;
  if (!membership && tenant.id && openSignup && !profile?.is_super_admin) await supabase.rpc("join_tenant", { p_tenant: tenant.id });
  const isMember = Boolean(membership) || (Boolean(tenant.id) && openSignup);
  const role: Role = membership?.role ?? (isMember ? "student" : null);
  const isTenantAdmin = role === "admin" || Boolean(profile?.is_super_admin);
  return { supabase, tenant, user, profile, role, isTenantAdmin, isMember };
});

export async function requireUser(next = "/") {
  const ctx = await getCurrentUser();
  if (!ctx.user) redirect(`/login?next=${encodeURIComponent(next)}`);
  // Quien activó la app autenticadora debe escribir su código antes de seguir.
  if ((await mfaState(ctx.supabase)).needsCode) redirect(`/mfa?next=${encodeURIComponent(next)}`);
  return ctx as typeof ctx & { user: NonNullable<typeof ctx.user> };
}

/**
 * Paneles de administración e instructor: exigen la verificación en dos pasos (app autenticadora).
 * Sin app activada se envía a activarla; con app, a escribir el código.
 */
async function requireStrongAuth(supabase: Awaited<ReturnType<typeof createClient>>, next: string) {
  const s = await mfaState(supabase);
  if (s.current === "aal2") return;
  if (s.hasFactor) redirect(`/mfa?next=${encodeURIComponent(next)}`);
  redirect(`/mi-cuenta/seguridad?obligatorio=1&next=${encodeURIComponent(next)}`);
}

/** Administrador de la empresa del sitio actual (o superadministrador). */
export async function requireAdmin() {
  const ctx = await requireUser("/admin");
  if (!ctx.isTenantAdmin) redirect("/");
  await requireStrongAuth(ctx.supabase, "/admin");
  return ctx;
}

/** Superadministrador de toda la plataforma (el dueño de la plataforma). */
export async function requireSuperAdmin() {
  const ctx = await requireUser("/admin/empresas");
  if (!ctx.profile?.is_super_admin) redirect("/");
  await requireStrongAuth(ctx.supabase, "/admin/empresas");
  return ctx;
}

export type Instructor = {
  user_id: string;
  tenant_id: string;
  slug: string;
  display_name: string;
  headline: string;
  specialty: string;
  bio: string;
  photo_url: string | null;
  website: string | null;
  status: "pending" | "approved" | "rejected";
  review_note: string;
};

/** Perfil de instructor del usuario actual en la empresa del sitio (o null). */
export const getMyInstructor = cache(async () => {
  const { supabase, user, tenant } = await getCurrentUser();
  if (!user) return null;
  const { data } = await supabase
    .from("instructors")
    .select("user_id, tenant_id, slug, display_name, headline, specialty, bio, photo_url, website, status, review_note")
    .eq("user_id", user.id)
    .eq("tenant_id", tenant.id)
    .maybeSingle<Instructor>();
  return data;
});

/** Instructor aprobado en la empresa del sitio actual. */
export async function requireInstructor() {
  const ctx = await requireUser("/instructor");
  const instructor = await getMyInstructor();
  if (instructor?.status !== "approved") redirect("/ensenar");
  await requireStrongAuth(ctx.supabase, "/instructor");
  return { ...ctx, instructor };
}

export type EditorArea = "admin" | "instructor";

/**
 * Quien puede editar un curso: el administrador de la empresa o su instructor dueño.
 * `area` dice desde qué panel se edita, para volver al mismo lugar.
 */
export async function requireCourseEditor(courseId: string, area: EditorArea) {
  const ctx = await requireUser(area === "admin" ? "/admin" : "/instructor");
  const { data: course } = await ctx.supabase
    .from("courses")
    .select("id, slug, title, instructor_id, review_status, published")
    .eq("id", courseId)
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle<{ id: string; slug: string; title: string; instructor_id: string | null; review_status: string; published: boolean }>();
  const fallback = area === "admin" ? "/admin" : "/instructor";
  if (!course) redirect(fallback);
  const isOwner = course.instructor_id === ctx.user.id && (await getMyInstructor())?.status === "approved";
  if (area === "admin" ? !ctx.isTenantAdmin : !isOwner) redirect(fallback);
  await requireStrongAuth(ctx.supabase, fallback);
  const base = area === "admin" ? `/admin/cursos/${course.id}` : `/instructor/cursos/${course.id}`;
  return { ...ctx, course, isOwner, area, base };
}

export const parseArea = (value: FormDataEntryValue | null): EditorArea => (value === "instructor" ? "instructor" : "admin");
