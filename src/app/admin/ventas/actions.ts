"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";

const back = (msg: string, ok = false) => redirect(`/admin/ventas?${ok ? "ok" : "error"}=${encodeURIComponent(msg)}`);

export async function setInstructorShare(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const share = Number.parseInt(String(formData.get("instructor_share") ?? ""), 10);
  if (!(share >= 0 && share <= 100)) back("El porcentaje debe estar entre 0 y 100.");
  const { error } = await supabase.from("tenants").update({ instructor_share: share }).eq("id", tenant.id);
  if (error) back("No se pudo guardar el porcentaje.");
  revalidatePath("/admin/ventas");
  back("Porcentaje guardado. Se aplica a las ventas nuevas.", true);
}

export async function recordPayout(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const instructorId = String(formData.get("instructor_id") ?? "");
  const cents = Math.round((Number.parseFloat(String(formData.get("amount") ?? "").replace(",", ".")) || 0) * 100);
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  if (cents <= 0) back("Escribe el monto que pagaste.");
  const { error } = await supabase.from("payouts").insert({ tenant_id: tenant.id, instructor_id: instructorId, amount_cents: cents, note });
  if (error) back("No se pudo registrar el pago.");
  revalidatePath("/admin/ventas");
  back("Pago al instructor registrado.", true);
}

export async function deletePayout(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  await supabase.from("payouts").delete().eq("id", String(formData.get("id") ?? "")).eq("tenant_id", tenant.id);
  revalidatePath("/admin/ventas");
  back("Registro borrado.", true);
}
