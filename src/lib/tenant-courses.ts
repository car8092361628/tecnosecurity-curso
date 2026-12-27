import type { SupabaseClient } from "@supabase/supabase-js";

type Row = { course_id: string; licensed: boolean };

/**
 * Cursos que ofrece una empresa: los suyos y los del catálogo que el superadministrador le habilitó.
 * `licensed` dice cuáles vienen del catálogo.
 */
export async function tenantCourses(supabase: SupabaseClient, tenantId: string) {
  const { data } = await supabase.rpc("tenant_course_ids", { p_tenant: tenantId });
  const rows = (data ?? []) as Row[];
  return {
    ids: rows.map((r) => r.course_id),
    licensed: new Set(rows.filter((r) => r.licensed).map((r) => r.course_id)),
  };
}
