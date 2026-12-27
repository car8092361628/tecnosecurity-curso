"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Cupos: vacío = sin límite; si no, un número entero positivo. */
function seatsOf(formData: FormData, back: string): number | null {
  const raw = str(formData, "seats");
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 1000000) redirect(`${back}?error=${encodeURIComponent("Los cupos deben ser un número entero mayor que 0, o quedar vacíos para no tener límite.")}`);
  return n;
}

export async function saveLicense(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const tenantId = str(formData, "tenant_id");
  const back = `/admin/empresas/${tenantId}/cursos`;
  const seats = seatsOf(formData, back);
  const { error } = await supabase
    .from("course_licenses")
    .upsert({ tenant_id: tenantId, course_id: str(formData, "course_id"), seats }, { onConflict: "tenant_id,course_id" });
  if (error) redirect(`${back}?error=${encodeURIComponent(error.message)}`);
  revalidatePath(back);
  redirect(`${back}?ok=1`);
}

export async function removeLicense(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const tenantId = str(formData, "tenant_id");
  const back = `/admin/empresas/${tenantId}/cursos`;
  const { error } = await supabase.from("course_licenses").delete().eq("tenant_id", tenantId).eq("course_id", str(formData, "course_id"));
  if (error) redirect(`${back}?error=${encodeURIComponent(error.message)}`);
  revalidatePath(back);
  redirect(`${back}?ok=1`);
}
