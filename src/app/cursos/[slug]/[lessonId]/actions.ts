"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";

export async function toggleComplete(formData: FormData) {
  const lessonId = String(formData.get("lesson_id"));
  const slug = String(formData.get("slug"));
  const nextId = formData.get("next_id");
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);

  if (formData.get("done") === "1") {
    await supabase.from("progress").delete().eq("user_id", user.id).eq("lesson_id", lessonId);
  } else {
    await supabase.from("progress").upsert({ user_id: user.id, lesson_id: lessonId });
    // Quien avanza en un curso queda inscrito (cuenta como alumno y puede dejar su reseña).
    const courseId = String(formData.get("course_id") ?? "");
    if (courseId) await supabase.from("enrollments").upsert({ user_id: user.id, course_id: courseId }, { ignoreDuplicates: true });
  }
  revalidatePath(`/cursos/${slug}`);
  if (formData.get("done") !== "1" && typeof nextId === "string" && nextId) {
    redirect(`/cursos/${slug}/${nextId}`);
  }
  revalidatePath(`/cursos/${slug}/${lessonId}`);
}

const back = (slug: string, lessonId: string, msg?: string) =>
  redirect(`/cursos/${slug}/${lessonId}${msg ? `?msg=${encodeURIComponent(msg)}` : ""}#preguntas`);

export async function askQuestion(formData: FormData) {
  const lessonId = String(formData.get("lesson_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const body = String(formData.get("body") ?? "").trim().slice(0, 4000);
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);
  if (body.length < 3) back(slug, lessonId, "Escribe tu pregunta (al menos 3 letras).");
  // course_id lo completa la base de datos a partir de la lección.
  const { error } = await supabase.from("lesson_questions").insert({ lesson_id: lessonId, user_id: user.id, body, course_id: String(formData.get("course_id") ?? "") });
  if (error) back(slug, lessonId, "Inscríbete en el curso para hacer preguntas.");
  revalidatePath(`/cursos/${slug}/${lessonId}`);
  back(slug, lessonId);
}

export async function answerQuestion(formData: FormData) {
  const lessonId = String(formData.get("lesson_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const body = String(formData.get("body") ?? "").trim().slice(0, 4000);
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);
  if (!body) back(slug, lessonId);
  const { error } = await supabase.from("lesson_answers").insert({ question_id: String(formData.get("question_id") ?? ""), user_id: user.id, body });
  if (error) back(slug, lessonId, "No se pudo publicar tu respuesta.");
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
  const lessonId = String(formData.get("lesson_id") ?? "");
  const courseId = String(formData.get("course_id") ?? "");
  const slug = String(formData.get("slug") ?? "");
  const { supabase, user } = await requireUser(`/cursos/${slug}/${lessonId}`);
  const body = String(formData.get("body") ?? "").trim().slice(0, 20000);
  const filePath = String(formData.get("file_path") ?? "");
  const validFile = filePath.startsWith(`${courseId}/${user.id}/`) && !filePath.includes("..");
  const done = (msg: string) => redirect(`/cursos/${slug}/${lessonId}?tarea=${encodeURIComponent(msg)}#tarea`);
  if (!body && !validFile) done("Escribe tu respuesta o sube un archivo.");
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
  if (error) done(error.message.includes("calificada") ? "La tarea ya fue calificada y no se puede cambiar." : "No se pudo entregar. Revisa que estés inscrito en el curso.");
  await supabase.from("progress").upsert({ user_id: user.id, lesson_id: lessonId });
  revalidatePath(`/cursos/${slug}`);
  done("¡Tarea entregada! Te avisaremos aquí cuando tenga nota.");
}
