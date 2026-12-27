import type { SupabaseClient } from "@supabase/supabase-js";

export type GradebookRow = {
  user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  tenant_name: string | null;
  enrolled_at: string;
  lessons_done: number;
  lessons_total: number;
  exam_score: number | null;
  exam_passed: boolean;
  assignments: Record<string, number | null>;
  certificate_code: string | null;
};
export type AssignmentLesson = { id: string; title: string; due_at: string | null };

export const personName = (r: { email: string; first_name: string | null; last_name: string | null }) =>
  [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email;

/** Promedio de las tareas calificadas (las que no tienen nota no cuentan). */
export function assignmentAverage(r: GradebookRow, tasks: AssignmentLesson[]) {
  const grades = tasks.map((t) => r.assignments[t.id]).filter((g): g is number => typeof g === "number");
  return grades.length ? Math.round(grades.reduce((a, b) => a + b, 0) / grades.length) : null;
}

/** Libro de calificaciones de un curso (vacío si quien consulta no edita el curso) y sus tareas en orden. */
export async function loadGradebook(supabase: SupabaseClient, courseId: string) {
  const [{ data: rows }, { data: tasks }] = await Promise.all([
    supabase.rpc("course_gradebook", { p_course: courseId }),
    supabase.from("lessons").select("id, title, due_at").eq("course_id", courseId).eq("kind", "tarea").order("position"),
  ]);
  return { rows: (rows ?? []) as GradebookRow[], tasks: (tasks ?? []) as AssignmentLesson[] };
}
