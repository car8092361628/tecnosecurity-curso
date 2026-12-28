"use server";

import { getCurrentUser } from "@/lib/auth";
import { youTubeId } from "@/lib/video";

/**
 * Entrega el ID de YouTube de una lección solo a quien puede verla (inscrito, quien edita el curso o vista previa).
 * Así el ID no queda escrito en la página: se pide después de comprobar el acceso.
 */
export async function lessonYouTubeId(lessonId: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(lessonId)) return null;
  const ctx = await getCurrentUser();
  if (!ctx?.user) return null;
  const { supabase } = ctx;
  const { data: lesson } = await supabase.from("lessons").select("course_id, video_url, is_preview").eq("id", lessonId).maybeSingle();
  if (!lesson) return null;
  if (!lesson.is_preview) {
    const [{ data: enrolled }, { data: canEdit }] = await Promise.all([
      supabase.rpc("is_enrolled", { p_course: lesson.course_id }),
      supabase.rpc("can_edit_course", { p_course: lesson.course_id }),
    ]);
    if (enrolled !== true && !canEdit) return null;
  }
  const id = youTubeId(lesson.video_url);
  if (!id) return null;
  // Se entrega codificado para que no aparezca tal cual en las herramientas del navegador.
  const salt = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  return Buffer.from(`${salt}${id.split("").reverse().join("")}`).toString("base64");
}
