"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { normalizeCouponCode } from "@/lib/coupons";

const back = (msg: string): never => redirect(`/admin/cupones?msg=${encodeURIComponent(msg)}`);
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function createCoupon(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/cupones");
  const code = normalizeCouponCode(formData.get("code"));
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) back("El código debe tener de 3 a 30 letras, números, guiones o guiones bajos.");
  const type = str(formData, "type");
  const value = Number(str(formData, "value").replace(",", "."));
  const percent = type === "percent" ? Math.round(value) : null;
  const amountCents = type === "amount" ? Math.round(value * 100) : null;
  if (percent !== null && !(percent >= 1 && percent <= 100)) back("El porcentaje debe estar entre 1 y 100.");
  if (amountCents !== null && !(amountCents > 0)) back("Escribe un monto de descuento mayor que 0.");
  const maxUsesRaw = str(formData, "max_uses");
  const maxUses = maxUsesRaw ? Math.round(Number(maxUsesRaw)) : null;
  if (maxUses !== null && !(maxUses > 0)) back("El límite de usos debe ser mayor que 0, o déjalo vacío.");
  const expires = str(formData, "expires_at");
  if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) back("Fecha de vencimiento no válida.");
  const courseId = str(formData, "course_id") || null;

  const { error } = await supabase.from("coupons").insert({
    tenant_id: tenant.id,
    code,
    course_id: courseId,
    percent_off: percent,
    amount_off_cents: amountCents,
    max_uses: maxUses,
    // Vence al terminar ese día (hora de República Dominicana, UTC-4)
    expires_at: expires ? `${expires}T23:59:59-04:00` : null,
    note: str(formData, "note").slice(0, 200),
  });
  if (error) back(error.code === "23505" ? "Ya existe un cupón con ese código." : "No se pudo crear el cupón. ¿Ya se ejecutó supabase/cupones.sql?");
  revalidatePath("/admin/cupones");
  back(`Cupón ${code} creado.`);
}

export async function setCouponActive(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/cupones");
  await supabase.from("coupons").update({ active: str(formData, "active") === "1" }).eq("id", str(formData, "id")).eq("tenant_id", tenant.id);
  revalidatePath("/admin/cupones");
}

export async function deleteCoupon(formData: FormData) {
  const { supabase, tenant } = await requireSuperAdmin("/admin/cupones");
  await supabase.from("coupons").delete().eq("id", str(formData, "id")).eq("tenant_id", tenant.id);
  revalidatePath("/admin/cupones");
  back("Cupón borrado.");
}
