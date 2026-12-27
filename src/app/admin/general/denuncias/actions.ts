"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";

export async function resolveReport(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const status = String(formData.get("status") ?? "");
  if (!["open", "reviewed", "dismissed"].includes(status)) redirect("/admin/general/denuncias");
  await supabase
    .from("content_reports")
    .update({
      status,
      admin_note: String(formData.get("note") ?? "").trim().slice(0, 1000),
      reviewed_at: status === "open" ? null : new Date().toISOString(),
    })
    .eq("id", String(formData.get("id") ?? ""));
  revalidatePath("/admin/general", "layout");
  redirect("/admin/general/denuncias?ok=1");
}

/** Activa o desactiva una regla de la plataforma (por ahora: exigir verificación del correo). */
export async function setPlatformSetting(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const key = String(formData.get("key") ?? "");
  if (key !== "verify_contact_email") redirect("/admin/general/registros");
  await supabase
    .from("platform_settings")
    .upsert({ key, value: formData.get("value") === "1", updated_at: new Date().toISOString() });
  revalidatePath("/admin/general", "layout");
  redirect("/admin/general/registros?ok=ajuste");
}
