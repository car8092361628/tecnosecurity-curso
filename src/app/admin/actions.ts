"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { generateCertificateCode } from "@/lib/certificates";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export async function createCourse(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const title = str(formData, "title");
  if (!title) return;
  const { data, error } = await supabase
    .from("courses")
    .insert({ tenant_id: tenant.id, title, slug: slugify(str(formData, "slug") || title), summary: str(formData, "summary") })
    .select("id")
    .single();
  if (error) redirect(`/admin?error=${encodeURIComponent(error.message)}`);
  redirect(`/admin/cursos/${data.id}`);
}

export async function updateCourse(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const id = str(formData, "id");
  const { error } = await supabase
    .from("courses")
    .update({
      title: str(formData, "title"),
      slug: slugify(str(formData, "slug")),
      summary: str(formData, "summary"),
      description: str(formData, "description"),
      image_url: str(formData, "image_url") || null,
      published: formData.get("published") === "on",
    })
    .eq("id", id)
    .eq("tenant_id", tenant.id);
  if (error) redirect(`/admin/cursos/${id}?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/", "layout");
  redirect(`/admin/cursos/${id}?ok=1`);
}

export async function deleteCourse(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  await supabase.from("courses").delete().eq("id", str(formData, "id")).eq("tenant_id", tenant.id);
  revalidatePath("/", "layout");
  redirect("/admin");
}

// Evita tocar cursos de otra empresa (importante para el superadministrador, que puede ver todas).
async function assertOwnCourse(supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"], tenantId: string, courseId: string) {
  const { data } = await supabase.from("courses").select("id").eq("id", courseId).eq("tenant_id", tenantId).maybeSingle();
  if (!data) redirect("/admin");
}

export async function addLesson(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const courseId = str(formData, "course_id");
  await assertOwnCourse(supabase, tenant.id, courseId);
  const { count } = await supabase.from("lessons").select("id", { count: "exact", head: true }).eq("course_id", courseId);
  await supabase.from("lessons").insert({
    course_id: courseId,
    position: (count ?? 0) + 1,
    title: str(formData, "title"),
    video_url: str(formData, "video_url") || null,
    content: str(formData, "content"),
  });
  revalidatePath(`/admin/cursos/${courseId}`);
}

export async function updateLesson(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const courseId = str(formData, "course_id");
  await assertOwnCourse(supabase, tenant.id, courseId);
  await supabase
    .from("lessons")
    .update({
      title: str(formData, "title"),
      position: Number(str(formData, "position")) || 1,
      video_url: str(formData, "video_url") || null,
      content: str(formData, "content"),
    })
    .eq("id", str(formData, "id"))
    .eq("course_id", courseId);
  revalidatePath(`/admin/cursos/${courseId}`);
}

export async function deleteLesson(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const courseId = str(formData, "course_id");
  await assertOwnCourse(supabase, tenant.id, courseId);
  await supabase.from("lessons").delete().eq("id", str(formData, "id")).eq("course_id", courseId);
  revalidatePath(`/admin/cursos/${str(formData, "course_id")}`);
}

export async function issueCertificate(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const courseId = str(formData, "course_id");
  const { data: course } = await supabase.from("courses").select("title").eq("id", courseId).eq("tenant_id", tenant.id).single();
  if (!course) redirect(`/admin/certificados?error=${encodeURIComponent("Curso no encontrado")}`);

  const issued = str(formData, "issued_at") || new Date().toISOString().slice(0, 10);
  const expires = new Date(`${issued}T00:00:00Z`);
  expires.setUTCFullYear(expires.getUTCFullYear() + 2);

  // Reintenta si el código aleatorio ya existe (muy improbable)
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCertificateCode(tenant.cert_prefix);
    const { error } = await supabase.from("certificates").insert({
      tenant_id: tenant.id,
      code,
      user_id: str(formData, "user_id") || null,
      first_name: str(formData, "first_name"),
      last_name: str(formData, "last_name"),
      course_id: courseId,
      course_title: course.title,
      modality: str(formData, "modality") === "teorico" ? "teorico" : "teorico-practico",
      hours: Number(str(formData, "hours")) || null,
      issued_at: issued,
      expires_at: expires.toISOString().slice(0, 10),
    });
    if (!error) {
      revalidatePath("/admin/certificados");
      redirect(`/admin/certificados?issued=${code}`);
    }
    if (error.code !== "23505") redirect(`/admin/certificados?error=${encodeURIComponent(error.message)}`);
  }
  redirect(`/admin/certificados?error=${encodeURIComponent("No se pudo generar un código único")}`);
}

export async function setRevoked(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  await supabase
    .from("certificates")
    .update({ revoked: formData.get("revoked") === "1" })
    .eq("code", str(formData, "code"))
    .eq("tenant_id", tenant.id);
  revalidatePath("/admin/certificados");
}
