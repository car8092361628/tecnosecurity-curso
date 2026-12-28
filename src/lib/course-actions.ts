"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseArea, requireCourseEditor } from "@/lib/auth";
import { slugify } from "@/lib/slug";
import { bunnyVideoId } from "@/lib/bunny";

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
    price_cents: Math.round(Math.min(10000, Math.max(0, Number.parseFloat(str(formData, "price").replace(",", ".")) || 0)) * 100),
    sequential: formData.get("sequential") === "on",
  };
  if ((values.price_cents as number) > 0 && (values.price_cents as number) < 100) {
    redirect(`${base}?error=${encodeURIComponent("El precio mínimo de un curso pagado es 1 USD.")}`);
  }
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

/** Un enlace http(s) o un video protegido de Bunny ("bunny:<id>"). */
function cleanVideoUrl(value: string) {
  if (!value) return null;
  if (value.startsWith("bunny:")) return bunnyVideoId(value) ? value.toLowerCase() : null;
  return /^https?:\/\//i.test(value) ? value.slice(0, 2000) : null;
}

const KINDS = ["video", "texto", "archivo", "en_vivo", "tarea"] as const;

/** Lee y valida los campos de una lección. El archivo debe estar en la carpeta del curso. */
function lessonValues(formData: FormData, courseId: string) {
  const kind = (KINDS as readonly string[]).includes(str(formData, "kind")) ? str(formData, "kind") : "video";
  const filePath = str(formData, "file_path");
  const validFile = filePath.startsWith(`${courseId}/`) && !filePath.includes("..");
  const minutes = Number.parseInt(str(formData, "duration_minutes"), 10);
  const liveAt = str(formData, "live_at");
  const liveDate = liveAt ? new Date(`${liveAt}${str(formData, "tz_offset") || "Z"}`) : null;
  return {
    title: str(formData, "title").slice(0, 200) || "Lección sin título",
    kind,
    section_id: str(formData, "section_id") || null,
    video_url: cleanVideoUrl(str(formData, "video_url")),
    content: str(formData, "content").slice(0, 20000),
    duration_minutes: minutes >= 1 && minutes <= 1440 ? minutes : null,
    is_preview: formData.get("is_preview") === "on",
    // Una sola fecha en el formulario: la de la clase en vivo, o la fecha límite si es una tarea.
    live_at: kind !== "tarea" && liveDate && !Number.isNaN(liveDate.getTime()) ? liveDate.toISOString() : null,
    due_at: kind === "tarea" && liveDate && !Number.isNaN(liveDate.getTime()) ? liveDate.toISOString() : null,
    file_path: validFile ? filePath : null,
    file_name: validFile ? str(formData, "file_name").slice(0, 200) || filePath.split("/").pop()! : null,
  };
}

async function nextPosition(supabase: Awaited<ReturnType<typeof editor>>["supabase"], courseId: string, sectionId: string | null) {
  let q = supabase.from("lessons").select("position").eq("course_id", courseId).order("position", { ascending: false }).limit(1);
  q = sectionId ? q.eq("section_id", sectionId) : q.is("section_id", null);
  const { data } = await q.maybeSingle();
  return (data?.position ?? 0) + 1;
}

export async function addLesson(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  const values = lessonValues(formData, course.id);
  const { error } = await supabase.from("lessons").insert({ ...values, course_id: course.id, position: await nextPosition(supabase, course.id, values.section_id) });
  if (error) redirect(`${base}?error=${encodeURIComponent("No se pudo agregar la lección.")}`);
  revalidatePath(base);
  redirect(`${base}?ok=1#temario`);
}

export async function updateLesson(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  const id = str(formData, "id");
  const values = lessonValues(formData, course.id);
  const { data: before } = await supabase.from("lessons").select("file_path, section_id").eq("id", id).eq("course_id", course.id).maybeSingle();
  if (!before) redirect(base);
  const extra = before.section_id !== values.section_id ? { position: await nextPosition(supabase, course.id, values.section_id) } : {};
  const { error } = await supabase.from("lessons").update({ ...values, ...extra }).eq("id", id).eq("course_id", course.id);
  if (error) redirect(`${base}?error=${encodeURIComponent("No se pudo guardar la lección.")}`);
  // Borra el archivo anterior si se cambió o se quitó.
  if (before.file_path && before.file_path !== values.file_path) await supabase.storage.from("course-files").remove([before.file_path]);
  revalidatePath(base);
  redirect(`${base}?ok=1#temario`);
}

export async function deleteLesson(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  const id = str(formData, "id");
  const { data: lesson } = await supabase.from("lessons").select("file_path").eq("id", id).eq("course_id", course.id).maybeSingle();
  await supabase.from("lessons").delete().eq("id", id).eq("course_id", course.id);
  if (lesson?.file_path) await supabase.storage.from("course-files").remove([lesson.file_path]);
  revalidatePath(base);
  redirect(`${base}#temario`);
}

export async function addSection(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  const title = str(formData, "title").slice(0, 120);
  if (!title) redirect(`${base}#temario`);
  const { data: last } = await supabase.from("sections").select("position").eq("course_id", course.id).order("position", { ascending: false }).limit(1).maybeSingle();
  await supabase.from("sections").insert({ course_id: course.id, title, position: (last?.position ?? 0) + 1 });
  revalidatePath(base);
  redirect(`${base}#temario`);
}

export async function renameSection(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  const title = str(formData, "title").slice(0, 120);
  if (title) await supabase.from("sections").update({ title }).eq("id", str(formData, "id")).eq("course_id", course.id);
  revalidatePath(base);
  redirect(`${base}#temario`);
}

/** Borra la sección; sus lecciones no se pierden, quedan "sin sección". */
export async function deleteSection(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  await supabase.from("sections").delete().eq("id", str(formData, "id")).eq("course_id", course.id);
  revalidatePath(base);
  redirect(`${base}#temario`);
}

/** Guarda el orden que se armó arrastrando: secciones y lecciones (con su sección). */
export async function reorderCurriculum(formData: FormData) {
  const { supabase, course, base } = await editor(formData);
  let order: { sections?: unknown; lessons?: unknown };
  try {
    order = JSON.parse(str(formData, "order"));
  } catch {
    redirect(base);
  }
  const uuid = /^[0-9a-f-]{36}$/i;
  const sectionIds = (Array.isArray(order.sections) ? order.sections : []).filter((x): x is string => typeof x === "string" && uuid.test(x));
  const lessons = (Array.isArray(order.lessons) ? order.lessons : []).filter(
    (x): x is { id: string; section_id: string | null } =>
      !!x && typeof x.id === "string" && uuid.test(x.id) && (x.section_id === null || (typeof x.section_id === "string" && uuid.test(x.section_id))),
  );
  const valid = new Set(sectionIds);
  const counters = new Map<string, number>();
  const results = await Promise.all([
    ...sectionIds.map((id, i) => supabase.from("sections").update({ position: i + 1 }).eq("id", id).eq("course_id", course.id)),
    ...lessons.map((l) => {
      const section = l.section_id && valid.has(l.section_id) ? l.section_id : null;
      const key = section ?? "none";
      const position = (counters.get(key) ?? 0) + 1;
      counters.set(key, position);
      return supabase.from("lessons").update({ section_id: section, position }).eq("id", l.id).eq("course_id", course.id);
    }),
  ]);
  const failed = results.some((r) => r.error);
  revalidatePath(base);
  redirect(failed ? `${base}?error=${encodeURIComponent("No se pudo guardar todo el orden. Recarga e intenta de nuevo.")}#temario` : `${base}?ok=orden#temario`);
}
