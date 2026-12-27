import type { SupabaseClient } from "@supabase/supabase-js";

export type ReportRow = {
  user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  groups: string | null;
  course_id: string;
  course_title: string;
  enrolled_at: string;
  lessons_done: number;
  lessons_total: number;
  exam_passed: boolean;
  best_score: number | null;
  certificate_code: string | null;
  last_activity: string | null;
};

export type ReportFilters = { curso: string; grupo: string; estado: string };

export const STATUS: Record<string, string> = {
  sin_empezar: "Sin empezar",
  en_curso: "En curso",
  lecciones_completas: "Lecciones completas",
  aprobado: "Aprobado",
};

export function statusOf(r: ReportRow) {
  if (r.exam_passed || r.certificate_code) return "aprobado";
  if (r.lessons_total > 0 && r.lessons_done >= r.lessons_total) return "lecciones_completas";
  if (r.lessons_done > 0 || r.best_score !== null) return "en_curso";
  return "sin_empezar";
}

export const percent = (r: ReportRow) => (r.lessons_total ? Math.round((100 * Math.min(r.lessons_done, r.lessons_total)) / r.lessons_total) : 0);

export function readFilters(sp: Record<string, string | string[] | undefined>): ReportFilters {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  return { curso: one(sp.curso), grupo: one(sp.grupo), estado: one(sp.estado) };
}

/** Avance de los alumnos de la empresa, con los filtros elegidos. */
export async function loadReport(supabase: SupabaseClient, tenantId: string, f: ReportFilters) {
  const { data, error } = await supabase.rpc("tenant_report", { p_tenant: tenantId });
  if (error) throw new Error(error.message);
  return ((data ?? []) as ReportRow[]).filter(
    (r) =>
      (!f.curso || r.course_id === f.curso) &&
      (!f.grupo || (r.groups ?? "").split(", ").includes(f.grupo)) &&
      (!f.estado || statusOf(r) === f.estado),
  );
}
