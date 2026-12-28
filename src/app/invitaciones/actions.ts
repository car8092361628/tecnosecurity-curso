"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";

/** Solo rutas internas, para no redirigir a otro sitio. */
function safePath(value: FormDataEntryValue | null) {
  const path = String(value ?? "");
  return path.startsWith("/") && !path.startsWith("//") ? path : "/mi-cuenta";
}

/** Aceptar la invitación de una empresa: desde ese momento la empresa ve a la persona. */
export async function acceptInvitation(formData: FormData) {
  const next = safePath(formData.get("next"));
  const { supabase } = await requireUser(next);
  const { data, error } = await supabase.rpc("accept_invitation", { p_tenant: String(formData.get("tenant_id") ?? "") });
  revalidatePath("/", "layout");
  const sep = next.includes("?") ? "&" : "?";
  if (error || !data) {
    // Sin 04_correo_verificado_y_mfa.sql la función no existe y queda el mensaje general.
    const { data: verified } = await supabase.rpc("my_email_verified");
    redirect(`/mi-cuenta?invitacion=${verified === false ? "correo" : "error"}`);
  }
  redirect(`${next}${sep}invitacion=aceptada`);
}
