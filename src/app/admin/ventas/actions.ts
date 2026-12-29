"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient, isAdminClientConfigured } from "@/lib/supabase/admin";
import { normalizeWhatsapp } from "@/lib/whatsapp";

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

export async function setWhatsapp(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const number = normalizeWhatsapp(formData.get("whatsapp"));
  if (number === null) return back("Ese número no es válido. Escríbelo con el código de país, por ejemplo +1 809 555 0100.");
  const { error } = await supabase.from("tenants").update({ whatsapp: number || null }).eq("id", tenant.id);
  if (error) back("No se pudo guardar el número.");
  revalidatePath("/admin/ventas");
  back(number ? "Número guardado. Los alumnos ya pueden pedir el pago por transferencia." : "Pago por transferencia desactivado.", true);
}

// Los pagos los escribe solo el servidor. Las funciones de la base comprueban que la solicitud sea de esta empresa.
const TRANSFER_RESULT: Record<string, [message: string, ok: boolean]> = {
  completed: ["Transferencia confirmada. El alumno ya está inscrito.", true],
  cancelled: ["Solicitud descartada.", true],
  refunded: ["Transferencia anulada. El alumno ya no tiene el curso; devuélvele el dinero desde tu banco.", true],
  enrolled: ["Ese alumno ya tiene el curso, así que no se registró otra venta. Puedes descartar la solicitud.", false],
  missing: ["No se encontró esa solicitud.", false],
};

async function transferAction(fn: "confirm_transfer" | "void_transfer", formData: FormData) {
  const { tenant, user } = await requireAdmin();
  if (!isAdminClientConfigured()) back("Falta la clave de Supabase en el servidor.");
  const { data, error } = await createAdminClient().rpc(fn, {
    p_order: String(formData.get("order") ?? ""),
    p_tenant: tenant.id,
    p_actor: user.id,
    ...(fn === "confirm_transfer" ? { p_reference: String(formData.get("reference") ?? "") } : {}),
  });
  if (error) console.error(`${fn} failed`, error.message);
  const known = error ? undefined : TRANSFER_RESULT[data as string];
  if (!known) return back("No se pudo completar. Intenta de nuevo.");
  revalidatePath("/admin", "layout");
  // Alguien ya la había resuelto antes de confirmar aquí.
  if (fn === "confirm_transfer" && (data === "cancelled" || data === "refunded")) return back("Esa solicitud ya estaba descartada o anulada.");
  back(...known);
}

export async function confirmTransfer(formData: FormData) {
  await transferAction("confirm_transfer", formData);
}

export async function voidTransfer(formData: FormData) {
  await transferAction("void_transfer", formData);
}
