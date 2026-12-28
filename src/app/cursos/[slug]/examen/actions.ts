"use server";

import { getT } from "@/i18n/server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";

const page = (slug: string, qs: string) => `/cursos/${encodeURIComponent(slug)}/examen?${qs}`;

export async function startExam(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  const { supabase } = await requireUser(`/cursos/${slug}/examen`);
  const { t, tr } = await getT();
  const { data, error } = await supabase.rpc("start_exam_attempt", { p_exam: String(formData.get("exam_id") ?? "") });
  if (error || !data) redirect(page(slug, `error=${encodeURIComponent(error ? tr(error.message) : t("No se pudo empezar el examen"))}`));
  redirect(page(slug, `intento=${data}`));
}

export async function submitExam(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  const attemptId = String(formData.get("attempt_id") ?? "");
  const { supabase } = await requireUser(`/cursos/${slug}/examen`);

  // Respuestas llegan como q_<id de pregunta> = <índice elegido>
  const answers: Record<string, number> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("q_") && /^\d+$/.test(String(value))) answers[key.slice(2)] = Number(value);
  }
  const { error } = await supabase.rpc("submit_exam_attempt", { p_attempt: attemptId, p_answers: answers });
  if (error) redirect(page(slug, `error=${encodeURIComponent((await getT()).tr(error.message))}`));
  redirect(page(slug, `resultado=${attemptId}`));
}
