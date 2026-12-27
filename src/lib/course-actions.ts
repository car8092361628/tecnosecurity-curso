"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseArea, requireCourseEditor } from "@/lib/auth";
import { slugify } from "@/lib/slug";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function editor(formData: FormData) {
  return requireCourseEditor(str(formData, "course_id"), parseArea(formData.get("area")));
}

export async function saveCourse(formData: FormData) {
  const { supabase, course, area, base } = await editor(formData);
  const values: Record<string, unknown> = {
    title: str(formData, "title"),
    slug: slugify(str(formData, "slug")) || course.slug,
    summary: str(formData, "summary"),
    description: str(formData, "description"),
    image_url: str(formData, "image_url") || null,
    category_id: str(formData, "category_id") || null,
    level: ["principiante", "intermedio", "avanzado"].includes(str(formData, "level")) ? str(formData, "level") : "todos",
    language: str(formData, "language").slice(0, 40) || "Español",
    estimated_hours: Math.min(1000, Math.max(0, Number.parseInt(str(formData, "estimated_hours"), 10) || 0)) || null,
    what_you_learn: str(formData, "what_you_learn").slice(0, 4000),
    requirements: str(formData, "requirements").slice(0, 4000),
    promo_video_url: str(formData, "promo_video_url") || null,
  };
  // Solo el administrador publica o despublica; para el instructor lo decide la revisión.
  if (area === "admin") values.published = formData.get("published") === "on";
  const { error } = await supabase.from("courses").update(values).eq("id", course.id);
  if (error) redirect(`${base}?error=${encodeURIComponent(error.code === "23505" ? "Esa dirección ya la usa otro curso." : error.message)}`);
  revalidatePath("/", "layout");
  redirect(`${base}?ok=1`);
}

export async function submitForReview(formData: FormData) {
  const { supabase, course, isOwner, base } = await editor(formData);
  if (!isOwner) redirect(base);
  const { count } = await supabase.from("lessons").select("id", { count: "exact", head: true }).eq("course_id", course.id);
  if (!count) redirect(`${base}?error=${encodeURIComponent("Agrega al menos una lección antes de enviarlo a revisión.")}`);
  const { error } = await supabase.from("courses").update({ review_status: "review" }).eq("id", course.id);
  if (error) redirect(`${base}?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/", "layout");
  redirect(`${base}?ok=revision`);
}

export async function deleteCourse(formData: FormData) {
  const { supabase, course, area, base } = await editor(formData);
  const { error, count } = await supabase.from("courses").delete({ count: "exact" }).eq("id", course.id);
  if (error || !count) redirect(`${base}?error=${encodeURIComponent("No se pudo eliminar. Un curso ya publicado solo lo puede eliminar el administrador.")}`);
  revalidatePath("/", "layout");
  redirect(area === "admin" ? "/admin" : "/instructor");
}

export async function addLesson(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  const { count } = await supabase.from("lessons").select("id", { count: "exact", head: true }).eq("course_id", course.id);
  await supabase.from("lessons").insert({
    course_id: course.id,
    position: (count ?? 0) + 1,
    title: str(formData, "title"),
    video_url: str(formData, "video_url") || null,
    content: str(formData, "content"),
  });
  revalidatePath(base);
}

export async function updateLesson(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  await supabase
    .from("lessons")
    .update({
      title: str(formData, "title"),
      position: Number(str(formData, "position")) || 1,
      video_url: str(formData, "video_url") || null,
      content: str(formData, "content"),
    })
    .eq("id", str(formData, "id"))
    .eq("course_id", course.id);
  revalidatePath(base);
}

export async function deleteLesson(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  await supabase.from("lessons").delete().eq("id", str(formData, "id")).eq("course_id", course.id);
  revalidatePath(base);
}
