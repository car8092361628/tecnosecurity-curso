"use server";

import { getT } from "@/i18n/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";

export async function toggleComplete(formData: FormData) {
  const { t } = await getT();
  const lessonId = String(formData.get("lesson_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const nextId = formData.get("next_id");
  const coursePath = `/cursos/${encodeURIComponent(slug)}`;
  const lessonPath = `${coursePath}/${encodeURIComponent(lessonId)}`;
  const { supabase, user } = await requireUser(lessonPath);
  const feedback = (msg: string) => redirect(`${lessonPath}?progreso=${encodeURIComponent(msg)}`);

  // El curso se obtiene de la lección autorizada por RLS, no de un campo oculto.
  const { data: lesson, error: lessonError } = await supabase
    .from("lessons").select("course_id").eq("id", lessonId).maybeSingle();
  if (lessonError || !lesson) redirect(`${coursePath}?msg=${encodeURIComponent(t("Esta lección no está disponible."))}`);

  if (formData.get("done") === "1") {
    const { error } = await supabase.from("progress").delete().eq("user_id", user.id).eq("lesson_id", lessonId);
    if (error) feedback(t("No pudimos actualizar tu progreso. Intenta de nuevo."));
  } else {
    const { data: enrolled, error: enrollmentError } = await supabase.rpc("is_enrolled", { p_course: lesson.course_id });
    if (enrollmentError || enrolled !== true) feedback(t("Necesitas una inscripción vigente para marcar esta lección."));
    const { error } = await supabase.from("progress").upsert({ user_id: user.id, lesson_id: lessonId });
    if (error) feedback(t("No pudimos guardar tu progreso. Verifica tu inscripción e intenta de nuevo."));
  }
  revalidatePath(coursePath);
  revalidatePath(lessonPath);
  if (formData.get("done") !== "1" && typeof nextId === "string" && nextId) {
    const { data: next } = await supabase.from("lessons").select("id").eq("id", nextId).eq("course_id", lesson.course_id).maybeSingle();
    if (next) redirect(`${coursePath}/${next.id}`);
  }
}

const back = (slug: string, lessonId: string, msg?: string) =>
  redirect(`/cursos/${slug}/${lessonId}${msg ? `?msg=${encodeURIComponent(msg)}` : ""}#preguntas`);

export async function askQuestion(formData: FormData) {
  const { t } = await getT();
  const lessonId = String(formData.get("lesson_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const body = String(formData.get("body") ?? "").trim().slice(0, 4000);
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);
  if (body.length < 3) back(slug, lessonId, t("Escribe tu pregunta (al menos 3 letras)."));
  // course_id lo completa la base de datos a partir de la lección.
  const { error } = await supabase.from("lesson_questions").insert({ lesson_id: lessonId, user_id: user.id, body, course_id: String(formData.get("course_id") ?? "") });
  if (error) back(slug, lessonId, t("Inscríbete en el curso para hacer preguntas."));
  revalidatePath(`/cursos/${slug}/${lessonId}`);
  back(slug, lessonId);
}

export async function answerQuestion(formData: FormData) {
  const { t } = await getT();
  const lessonId = String(formData.get("lesson_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const body = String(formData.get("body") ?? "").trim().slice(0, 4000);
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);
  if (!body) back(slug, lessonId);
  const { error } = await supabase.from("lesson_answers").insert({ question_id: String(formData.get("question_id") ?? ""), user_id: user.id, body });
  if (error) back(slug, lessonId, t("No se pudo publicar tu respuesta."));
  revalidatePath(`/cursos/${slug}/${lessonId}`);
  back(slug, lessonId);
}

export async function deletePost(formData: FormData) {
  const lessonId = String(formData.get("lesson_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const { supabase } = await requireUser(`/cursos/${slug}/${lessonId}`);
  const table = formData.get("type") === "answer" ? "lesson_answers" : "lesson_questions";
  await supabase.from(table).delete().eq("id", String(formData.get("id") ?? ""));
  revalidatePath(`/cursos/${slug}/${lessonId}`);
  back(slug, lessonId);
}

/** Entrega (o vuelve a entregar, si aún no tiene nota) una tarea. Cuenta como lección vista. */
export async function submitAssignment(formData: FormData) {
  const { t } = await getT();
  const lessonId = String(formData.get("lesson_id") ?? "");
  const courseId = String(formData.get("course_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);
  const body = String(formData.get("body") ?? "").trim().slice(0, 20000);
  const filePath = String(formData.get("file_path") ?? "");
  const validFile = filePath.startsWith(`${courseId}/${user.id}/`) && !filePath.includes("..");
  const done = (msg: string) => redirect(`/cursos/${slug}/${lessonId}?tarea=${encodeURIComponent(msg)}#tarea`);
  if (!body && !validFile) done(t("Escribe tu respuesta o sube un archivo."));
  const { error } = await supabase.from("assignment_submissions").upsert(
    {
      lesson_id: lessonId,
      user_id: user.id,
      body,
      file_path: validFile ? filePath : null,
      file_name: validFile ? String(formData.get("file_name") ?? "").slice(0, 200) || filePath.split("/").pop() : null,
    },
    { onConflict: "lesson_id,user_id" },
  );
  if (error) done(error.message.includes("calificada") ? t("La tarea ya fue calificada y no se puede cambiar.") : t("No se pudo entregar. Revisa que estés inscrito en el curso."));
  const { error: progressError } = await supabase.from("progress").upsert({ user_id: user.id, lesson_id: lessonId });
  revalidatePath(`/cursos/${slug}`);
  if (progressError) done(t("Tarea entregada, pero no pudimos actualizar el progreso. Revisa tu inscripción."));
  done(t("¡Tarea entregada! Te avisaremos aquí cuando tenga nota."));
}
