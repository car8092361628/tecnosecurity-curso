import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { mfaState } from "@/lib/mfa";
import { toCsv } from "@/lib/csv";
import { loadReport, percent, STATUS, statusOf, type ReportFilters } from "@/lib/report";

export async function GET(request: Request) {
  const { supabase, user, tenant, isTenantAdmin } = await getCurrentUser();
  if (!user || !isTenantAdmin) return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  if ((await mfaState(supabase)).current !== "aal2") return NextResponse.json({ error: "Escribe el código de tu app autenticadora" }, { status: 403 });
  const sp = new URL(request.url).searchParams;
  const filters: ReportFilters = { curso: sp.get("curso") ?? "", grupo: sp.get("grupo") ?? "", estado: sp.get("estado") ?? "" };
  const rows = await loadReport(supabase, tenant.id, filters);
  const csv = toCsv([
    ["Nombre", "Apellido", "Correo", "Grupos", "Curso", "Inscrito el", "Lecciones vistas", "Lecciones totales", "Avance %", "Mejor nota examen", "Estado", "Certificado", "Última actividad"],
    ...rows.map((r) => [
      r.first_name,
      r.last_name,
      r.email,
      r.groups,
      r.course_title,
      r.enrolled_at?.slice(0, 10),
      r.lessons_done,
      r.lessons_total,
      percent(r),
      r.best_score,
      STATUS[statusOf(r)],
      r.certificate_code,
      r.last_activity?.slice(0, 10),
    ]),
  ]);
  const name = `avance-${tenant.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
