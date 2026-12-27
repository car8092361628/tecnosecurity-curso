"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getMyInstructor, requireUser } from "@/lib/auth";
import { slugify } from "@/lib/slug";

const str = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const https = (v: string) => (/^https:\/\/\S+$/.test(v) ? v : null);

export async function saveInstructorProfile(formData: FormData) {
  const { supabase, user, tenant } = await requireUser("/ensenar");
  const current = await getMyInstructor();
  const values = {
    display_name: str(formData, "display_name", 80),
    headline: str(formData, "headline", 120),
    specialty: str(formData, "specialty", 120),
    bio: str(formData, "bio", 4000),
    photo_url: https(str(formData, "photo_url", 500)),
    website: https(str(formData, "website", 500)),
  };
  if (values.display_name.length < 2) redirect(`/ensenar?error=${encodeURIComponent("Escribe tu nombre público.")}`);
  if (values.bio.length < 50) redirect(`/ensenar?error=${encodeURIComponent("Cuéntanos un poco más sobre ti (al menos 50 caracteres).")}`);

  if (current) {
    const { error } = await supabase.from("instructors").update(values).eq("user_id", user.id).eq("tenant_id", tenant.id);
    if (error) redirect(`/ensenar?error=${encodeURIComponent(error.message)}`);
  } else {
    // Dirección pública del perfil: nombre + sufijo corto para que no choque con otro instructor.
    const base = slugify(values.display_name).slice(0, 60) || "instructor";
    const slug = `${base}-${crypto.randomUUID().slice(0, 4)}`;
    const { error } = await supabase.from("instructors").insert({ ...values, user_id: user.id, tenant_id: tenant.id, slug });
    if (error) redirect(`/ensenar?error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath("/", "layout");
  redirect("/ensenar?ok=1");
}
