"use server";

import { getT } from "@/i18n/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { tenantCourses } from "@/lib/tenant-courses";

async function publishedCourse(slug: string) {
  const ctx = await requireUser(`/cursos/${slug}`);
  const { ids } = await tenantCourses(ctx.supabase, ctx.tenant.id);
  const { data: course } = await ctx.supabase
    .from("courses")
    .select("id, tenant_id, price_cents")
    .in("id", ids)
    .eq("slug", slug)
    .eq("published", true)
    .maybeSingle();
  if (!course) redirect("/cursos");
  return { ...ctx, course };
}

/** Inscripción gratuita en un clic; lleva directo a la primera lección. */
export async function enroll(formData: FormData) {
  const { t } = await getT();
  const slug = String(formData.get("slug") ?? "");
  const { supabase, user, tenant, course } = await publishedCourse(slug);
  // Los cursos pagados se compran con PayPal; los que la empresa tiene con licencia son gratis para sus miembros.
  if (course.price_cents > 0 && course.tenant_id === tenant.id) redirect(`/cursos/${slug}`);
  const { error } = await supabase
    .from("enrollments")
    .upsert({ user_id: user.id, course_id: course.id, tenant_id: tenant.id }, { ignoreDuplicates: true });
  if (error) redirect(`/cursos/${slug}?msg=${encodeURIComponent(t("No pudimos inscribirte. Intenta de nuevo."))}`);
  const { data: enrolled, error: enrollmentError } = await supabase.rpc("is_enrolled", { p_course: course.id });
  if (enrollmentError || enrolled !== true) redirect(`/cursos/${slug}?msg=${encodeURIComponent(t("No encontramos una inscripción vigente. Contacta al administrador."))}`);
  const { data: first } = await supabase.from("lessons").select("id").eq("course_id", course.id).order("position").limit(1).maybeSingle();
  revalidatePath(`/cursos/${slug}`);
  redirect(first ? `/cursos/${slug}/${first.id}` : `/cursos/${slug}?msg=${encodeURIComponent(t("¡Listo, ya estás inscrito!"))}`);
}

/** Crea o actualiza la reseña del alumno (una por curso). */
export async function saveReview(formData: FormData) {
  const { t } = await getT();
  const slug = String(formData.get("slug") ?? "");
  const { supabase, user, course } = await publishedCourse(slug);
  const rating = Number.parseInt(String(formData.get("rating") ?? ""), 10);
  const comment = String(formData.get("comment") ?? "").trim().slice(0, 2000);
  const back = (msg: string) => redirect(`/cursos/${slug}?msg=${encodeURIComponent(msg)}#resenas`);
  if (!(rating >= 1 && rating <= 5)) back(t("Elige de 1 a 5 estrellas."));

  const { data: existing } = await supabase.from("reviews").select("user_id").eq("user_id", user.id).eq("course_id", course.id).maybeSingle();
  const { error } = existing
    ? await supabase.from("reviews").update({ rating, comment }).eq("user_id", user.id).eq("course_id", course.id)
    : await supabase.from("reviews").insert({ user_id: user.id, course_id: course.id, rating, comment });
  if (error) back(t("Solo los alumnos inscritos pueden dejar una reseña."));
  revalidatePath(`/cursos/${slug}`);
  revalidatePath("/cursos");
  back(t("¡Gracias por tu reseña!"));
}

export async function deleteReview(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  const { supabase, user, course } = await publishedCourse(slug);
  await supabase.from("reviews").delete().eq("user_id", user.id).eq("course_id", course.id);
  revalidatePath(`/cursos/${slug}`);
  redirect(`/cursos/${slug}#resenas`);
}
