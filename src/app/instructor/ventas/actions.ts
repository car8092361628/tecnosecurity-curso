"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireInstructor } from "@/lib/auth";

export async function savePayoutEmail(formData: FormData) {
  const { supabase, user, tenant } = await requireInstructor();
  const email = String(formData.get("payout_email") ?? "").trim().toLowerCase().slice(0, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) redirect(`/instructor/ventas?error=${encodeURIComponent("Ese correo no es válido.")}`);
  const { error } = await supabase.from("instructors").update({ payout_email: email || null }).eq("user_id", user.id).eq("tenant_id", tenant.id);
  if (error) redirect(`/instructor/ventas?error=${encodeURIComponent("No se pudo guardar el correo.")}`);
  revalidatePath("/instructor/ventas");
  redirect("/instructor/ventas?ok=1");
}
