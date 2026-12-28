"use server";

import { getT } from "@/i18n/server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { REPORT_REASONS } from "@/lib/validaciones";

const str = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);

export async function submitReport(formData: FormData) {
  const tipo = str(formData, "tipo", 20) === "instructor" ? "instructor" : "curso";
  const id = str(formData, "id", 40);
  const here = `/denunciar?tipo=${tipo}&id=${encodeURIComponent(id)}`;
  const { t, tr } = await getT();
  const { supabase } = await requireUser(here);
  const reason = str(formData, "reason", 20);
  if (!REPORT_REASONS.some(([r]) => r === reason)) redirect(`${here}&error=${encodeURIComponent(t("Elige un motivo."))}`);
  const { data, error } = await supabase.rpc("submit_report", {
    p_tenant: str(formData, "tenant", 40),
    p_type: tipo === "curso" ? "course" : "instructor",
    p_target: id,
    p_reason: reason,
    p_details: str(formData, "details", 2000),
  });
  if (error || data !== "ok") redirect(`${here}&error=${encodeURIComponent(error ? t("No se pudo enviar. Intenta de nuevo.") : tr(String(data)))}`);
  redirect(`${here}&ok=1`);
}
