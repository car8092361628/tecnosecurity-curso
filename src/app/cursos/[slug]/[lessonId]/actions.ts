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
