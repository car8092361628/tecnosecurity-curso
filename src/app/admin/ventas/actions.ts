"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { authorizeWithCode } from "@/lib/mfa";
import { isPayPalConfigured, refundCapture, syncOrder } from "@/lib/paypal";
import { createAdminClient, isAdminClientConfigured } from "@/lib/supabase/admin";
import { normalizeWhatsapp } from "@/lib/whatsapp";

const back = (msg: string, ok = false) => redirect(`/admin/ventas?${ok ? "ok" : "error"}=${encodeURIComponent(msg)}`);

export async function setInstructorShare(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/ventas");
  const share = Number.parseInt(String(formData.get("instructor_share") ?? ""), 10);
  if (!(share >= 0 && share <= 100)) back("El porcentaje debe estar entre 0 y 100.");
  const { error } = await supabase.from("tenants").update({ instructor_share: share }).eq("id", tenant.id);
  if (error) back("No se pudo guardar el porcentaje.");
  revalidatePath("/admin/ventas");
  back("Porcentaje guardado. Se aplica a las ventas nuevas.", true);
}

export async function recordPayout(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/ventas");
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
  const { supabase, tenant } = await requireSuperAdmin("/admin/ventas");
  await supabase.from("payouts").delete().eq("id", String(formData.get("id") ?? "")).eq("tenant_id", tenant.id);
  revalidatePath("/admin/ventas");
  back("Registro borrado.", true);
}

export async function setWhatsapp(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/ventas");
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
  const { tenant, user } = await requireSuperAdmin("/admin/ventas");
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

/**
 * Devuelve por PayPal lo pagado por un curso (también si se compró junto con otros) y quita la inscripción.
 * El dinero sale de la cuenta PayPal de la plataforma, por eso solo puede hacerlo el administrador general
 * y cada devolución se autoriza con un código nuevo de su app autenticadora.
 */
export async function refundSale(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/ventas");
  if (!isPayPalConfigured()) back("Los pagos todavía no están configurados.");
  const missing = await authorizeWithCode(supabase, formData.get("code"));
  if (missing) return back(`No se devolvió nada. ${missing}`);
  const admin = createAdminClient();
  const load = () =>
    admin
      .from("payments")
      .select("id, course_title, status, amount_cents, refunded_cents, currency, provider_order_id, provider_capture_id")
      .eq("id", String(formData.get("id") ?? ""))
      .eq("tenant_id", tenant.id)
      .eq("provider", "paypal")
      .maybeSingle();
  let message = "No se pudo completar la devolución. Revisa la venta en PayPal antes de intentarlo otra vez.";
  let ok = false;
  try {
    const { data: found } = await load();
    if (found) {
      // Primero se pone al día: quizá ya se devolvió desde PayPal.
      await syncOrder(admin, found.provider_order_id);
      const { data: sale } = await load();
      const left = sale ? sale.amount_cents - sale.refunded_cents : 0;
      if (sale?.status !== "completed" || !sale.provider_capture_id || left <= 0) message = "Esta venta no tiene nada por devolver.";
      else {
        const res = await refundCapture(sale.provider_capture_id, { paymentId: sale.id, amountCents: left, currency: sale.currency });
        if (!res.ok || !res.data.id) console.error("paypal refund failed", sale.id, res.status, res.data);
        else if (res.data.status === "COMPLETED") {
          await syncOrder(admin, sale.provider_order_id, { id: res.data.id, status: "COMPLETED", amount: { currency_code: sale.currency, value: (left / 100).toFixed(2) }, custom_id: sale.id });
          ok = true;
          message = `Devolución hecha: «${sale.course_title}». El alumno ya no tiene acceso a ese curso.`;
        } else {
          ok = true;
          message = "PayPal recibió la devolución y la está procesando. La venta se actualizará sola cuando termine.";
        }
      }
    }
  } catch (e) {
    console.error("refund failed", e instanceof Error ? e.message : e);
  }
  revalidatePath("/admin/ventas");
  back(message, ok);
}
