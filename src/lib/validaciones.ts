import type { SupabaseClient } from "@supabase/supabase-js";

/** Columnas que agrega validaciones.sql. Se leen aparte para que nada falle si ese archivo aún no se ejecutó. */
export type ApplicationExtra = {
  email_verified_at: string | null;
  approved_at: string | null;
  revalidate_by: string | null;
  last_revalidated_at: string | null;
};

export async function getApplicationExtra(supabase: SupabaseClient, id: string): Promise<ApplicationExtra | null> {
  const { data, error } = await supabase
    .from("applications")
    .select("email_verified_at, approved_at, revalidate_by, last_revalidated_at")
    .eq("id", id)
    .maybeSingle<ApplicationExtra>();
  return error ? null : data;
}

export async function getSettingBool(supabase: SupabaseClient, key: string) {
  const { data, error } = await supabase.rpc("setting_bool", { p_key: key });
  return !error && data === true;
}

/** Días que faltan (negativo si ya venció) para una fecha "AAAA-MM-DD". */
export function daysUntil(date: string | null) {
  if (!date) return null;
  const [y, m, d] = date.split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / 86_400_000);
}

export const REPORT_REASONS = [
  ["inapropiado", "Contenido inapropiado u ofensivo"],
  ["copiado", "Copia contenido de otra persona (derechos de autor)"],
  ["enganoso", "No enseña lo que promete"],
  ["fraude", "Cobro indebido o fraude"],
  ["otro", "Otro motivo"],
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number][0];
export const REASON_LABEL = Object.fromEntries(REPORT_REASONS) as Record<ReportReason, string>;

export type ReportStatus = "open" | "reviewed" | "dismissed";
export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  open: "Abierta",
  reviewed: "Atendida",
  dismissed: "Descartada",
};

export type ContentReport = {
  id: string;
  reporter_id: string | null;
  tenant_id: string | null;
  target_type: "course" | "instructor";
  target_id: string;
  target_label: string;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  admin_note: string;
  created_at: string;
  reviewed_at: string | null;
};

export type QualityRow = {
  user_id: string;
  tenant_id: string;
  tenant_name: string;
  display_name: string;
  slug: string;
  reviews: number;
  rating_avg: number | null;
  sales: number;
  refunds: number;
  refund_rate: number | null;
  flagged: boolean;
};
