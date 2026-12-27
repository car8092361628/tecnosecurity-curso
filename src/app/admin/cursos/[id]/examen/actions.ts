"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(str(f, k), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Comprueba que el curso es de la empresa del sitio actual y devuelve su examen (si existe). */
async function ownCourse(courseId: string) {
  const ctx = await requireAdmin();
  const { data: course } = await ctx.supabase
    .from("courses")
    .select("id")
    .eq("id", courseId)
    .eq("tenant_id", ctx.tenant.id)
    .maybeSingle();
  if (!course) redirect("/admin");
  const { data: exam } = await ctx.supabase.from("exams").select("id").eq("course_id", courseId).maybeSingle();
  return { ...ctx, examId: exam?.id as string | undefined };
}

const back = (courseId: string, qs = "") => `/admin/cursos/${courseId}/examen${qs}`;

export async function saveExam(formData: FormData) {
  const courseId = str(formData, "course_id");
  const { supabase, examId } = await ownCourse(courseId);
  const values = {
    title: str(formData, "title") || "Examen final",
    instructions: str(formData, "instructions"),
    pass_score: int(formData, "pass_score", 70, 1, 100),
    time_limit_minutes: int(formData, "time_limit_minutes", 30, 1, 600),
    max_attempts: int(formData, "max_attempts", 2, 1, 20),
    requires_lessons: formData.get("requires_lessons") === "on",
    modality: str(formData, "modality") === "teorico-practico" ? "teorico-practico" : "teorico",
    hours: Number.parseInt(str(formData, "hours"), 10) > 0 ? Number.parseInt(str(formData, "hours"), 10) : null,
    published: formData.get("published") === "on",
  };
  const { error } = examId
    ? await supabase.from("exams").update(values).eq("id", examId)
    : await supabase.from("exams").insert({ ...values, course_id: courseId });
  if (error) redirect(back(courseId, `?error=${encodeURIComponent(error.message)}`));
  revalidatePath("/", "layout");
  redirect(back(courseId, "?ok=1"));
}

function readOptions(formData: FormData) {
  const raw = formData.getAll("option").map((o) => String(o).trim());
  const correctRaw = Number.parseInt(str(formData, "correct"), 10);
  // Se descartan las opciones vacías, ajustando el índice de la respuesta correcta
  const options: string[] = [];
  let correct = -1;
  raw.forEach((text, i) => {
    if (!text) return;
    if (i === correctRaw) correct = options.length;
    options.push(text);
  });
  return { options, correct };
}

export async function addQuestion(formData: FormData) {
  const courseId = str(formData, "course_id");
  const { supabase, examId } = await ownCourse(courseId);
  if (!examId) redirect(back(courseId, `?error=${encodeURIComponent("Primero guarda la configuración del examen.")}`));
  const { options, correct } = readOptions(formData);
  if (options.length < 2 || correct < 0) {
    redirect(back(courseId, `?error=${encodeURIComponent("Escribe al menos 2 opciones y marca la correcta.")}`));
  }
  const { count } = await supabase.from("exam_questions").select("id", { count: "exact", head: true }).eq("exam_id", examId);
  const { error } = await supabase.from("exam_questions").insert({
    exam_id: examId,
    position: (count ?? 0) + 1,
    prompt: str(formData, "prompt"),
    options,
    correct_index: correct,
  });
  if (error) redirect(back(courseId, `?error=${encodeURIComponent(error.message)}`));
  revalidatePath(back(courseId));
}

export async function updateQuestion(formData: FormData) {
  const courseId = str(formData, "course_id");
  const { supabase, examId } = await ownCourse(courseId);
  const { options, correct } = readOptions(formData);
  if (!examId || options.length < 2 || correct < 0) {
    redirect(back(courseId, `?error=${encodeURIComponent("Cada pregunta necesita al menos 2 opciones y una correcta.")}`));
  }
  const { error } = await supabase
    .from("exam_questions")
    .update({
      prompt: str(formData, "prompt"),
      position: int(formData, "position", 1, 1, 1000),
      options,
      correct_index: correct,
    })
    .eq("id", str(formData, "id"))
    .eq("exam_id", examId);
  if (error) redirect(back(courseId, `?error=${encodeURIComponent(error.message)}`));
  revalidatePath(back(courseId));
}

export async function deleteQuestion(formData: FormData) {
  const courseId = str(formData, "course_id");
  const { supabase, examId } = await ownCourse(courseId);
  if (examId) await supabase.from("exam_questions").delete().eq("id", str(formData, "id")).eq("exam_id", examId);
  revalidatePath(back(courseId));
}

/** Borra un intento para que el alumno pueda volver a rendir el examen. */
export async function grantRetry(formData: FormData) {
  const courseId = str(formData, "course_id");
  const { supabase, examId } = await ownCourse(courseId);
  if (examId) await supabase.from("exam_attempts").delete().eq("id", str(formData, "attempt_id")).eq("exam_id", examId);
  revalidatePath(back(courseId));
}
