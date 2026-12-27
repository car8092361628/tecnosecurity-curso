import type { SupabaseClient } from "@supabase/supabase-js";
import { tenantCourses } from "@/lib/tenant-courses";

export type Member = { user_id: string; email: string; first_name: string | null; last_name: string | null; role: string };

export const memberName = (m: { email: string; first_name: string | null; last_name: string | null }) =>
  [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email;

export async function tenantMembers(supabase: SupabaseClient, tenantId: string) {
  const { data } = await supabase.rpc("tenant_members", { p_tenant: tenantId });
  return ((data ?? []) as Member[]).sort((a, b) => memberName(a).localeCompare(memberName(b), "es"));
}

/** Cursos publicados que la empresa puede asignar: los suyos y los del catálogo habilitados. */
export async function assignableCourses(supabase: SupabaseClient, tenantId: string) {
  const { ids, licensed } = await tenantCourses(supabase, tenantId);
  const { data } = await supabase.from("courses").select("id, title").in("id", ids).eq("published", true).order("title");
  return (data ?? []).map((c) => ({ ...c, licensed: licensed.has(c.id) }));
}
