import { NextResponse } from "next/server";
import { d1Binding, fromBinding } from "@/lib/d1/conexion";
import { RETENTION } from "@/lib/retencion";
import { createAdminClient, isAdminClientConfigured } from "@/lib/supabase/admin";

export const maxDuration = 60;

/** Tarea diaria (vercel.json): borra los documentos de solicitudes cuyo plazo venció, los archivos sin dueño y las sesiones vencidas. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!isAdminClientConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  const binding = d1Binding();
  if (binding) {
    const { cleanAccounts } = await import("@/lib/cuentas/limpieza");
    await cleanAccounts(fromBinding(binding));
  }
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("expired_documents", { p_open_days: RETENTION.openDays, p_approved_days: RETENTION.approvedDays, p_limit: 200 });
  if (error) {
    console.error("documents retention query failed", error.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  const expired = (data ?? []) as { bucket: string; path: string }[];
  let failed = 0;
  for (const bucket of new Set(expired.map((f) => f.bucket))) {
    const paths = expired.filter((f) => f.bucket === bucket).map((f) => f.path);
    // Primero el archivo y después su registro: si algo falla, mañana se vuelve a intentar.
    const { error: removeError } = await admin.storage.from(bucket).remove(paths);
    const { error: forgetError } = removeError || bucket !== "application-files" ? { error: null } : await admin.rpc("forget_documents", { p_paths: paths });
    if (removeError || forgetError) {
      failed += 1;
      console.error(`documents retention failed: ${bucket}`, (removeError ?? forgetError)?.message);
    }
  }
  if (expired.length) console.warn(`documents retention: ${expired.length} expired, ${failed} bucket(s) failed`);
  return NextResponse.json({ ok: failed === 0, expired: expired.length }, { status: failed ? 500 : 200 });
}
