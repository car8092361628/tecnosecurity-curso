"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseArea, requireCourseEditor } from "@/lib/auth";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Pone (o quita) la nota y el comentario de una entrega. La base de datos impide tocar lo entregado. */
export async function gradeSubmission(formData: FormData) {
  const { supabase, course, base } = await requireCourseEditor(str(formData, "course_id"), parseArea(formData.get("area")));
  const back = `${base}/calificaciones`;
  const raw = str(formData, "grade");
  const grade = raw === "" ? null : Number(raw);
  if (grade !== null && (!Number.isInteger(grade) || grade < 0 || grade > 100)) {
    redirect(`${back}?error=${encodeURIComponent("La nota debe ser un número entero de 0 a 100.")}#entregas`);
  }
  const { error } = await supabase
    .from("assignment_submissions")
    .update({ grade, feedback: str(formData, "feedback").slice(0, 5000) })
    .eq("id", str(formData, "id"))
    .eq("course_id", course.id);
  if (error) redirect(`${back}?error=${encodeURIComponent(error.message)}#entregas`);
  revalidatePath(back);
  redirect(`${back}?ok=1#entregas`);
}
