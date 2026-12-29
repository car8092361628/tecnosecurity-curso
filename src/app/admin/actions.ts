"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { generateCertificateCode } from "@/lib/certificates";
import { slugify } from "@/lib/slug";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function createCourse(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const title = str(formData, "title");
  if (!title) return;
  const { data, error } = await supabase
    .from("courses")
    .insert({ tenant_id: tenant.id, title, slug: slugify(str(formData, "slug") || title), summary: str(formData, "summary") })
    .select("id")
    .single();
  if (error) redirect(`/admin?error=${encodeURIComponent(error.code === "23505" ? "Ya tienes un curso con ese nombre o dirección. Ábrelo desde la lista o elige otro nombre." : error.message)}`);
  redirect(`/admin/cursos/${data.id}`);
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
