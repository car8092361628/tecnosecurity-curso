import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { REASON_LABEL, REPORT_STATUS_LABEL, type ContentReport, type QualityRow, type ReportStatus } from "@/lib/validaciones";
import { resolveReport } from "./actions";

export const metadata = { title: "Denuncias y calidad" };

const STATUS_CLASS: Record<ReportStatus, string> = {
  open: "bg-amber-100 text-amber-900",
  reviewed: "bg-brand-50 text-brand-700",
  dismissed: "bg-slate-100 text-slate-600",
};

export default async function ReportsPage({ searchParams }: PageProps<"/admin/general/denuncias">) {
  const sp = await searchParams;
  const filter = sp.estado === "all" ? "all" : "open";
  const { supabase } = await requireSuperAdmin();

  let query = supabase
    .from("content_reports")
    .select("id, reporter_id, tenant_id, target_type, target_id, target_label, reason, details, status, admin_note, created_at, reviewed_at")
    .order("created_at", { ascending: false })
    .limit(200);
  if (filter === "open") query = query.eq("status", "open");
  const [{ data, error }, { data: qualityData }, { data: openAll }] = await Promise.all([
    query,
    supabase.rpc("instructor_quality"),
    supabase.from("content_reports").select("target_id").eq("status", "open"),
  ]);
  if (error) {
    return <p className="card text-sm text-amber-800">Ejecuta <code>supabase/validaciones.sql</code> en Supabase para ver las denuncias.</p>;
  }
  const reports = (data ?? []) as ContentReport[];
  const quality = (qualityData ?? []) as QualityRow[];
  const flagged = quality.filter((q) => q.flagged);
  // Cuántas denuncias abiertas tiene cada curso o instructor.
  const openCount = new Map<string, number>();
  for (const r of (openAll ?? []) as { target_id: string }[]) openCount.set(r.target_id, (openCount.get(r.target_id) ?? 0) + 1);

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-2 text-xl font-bold">Denuncias</h2>
          <Link href="/admin/general/denuncias" className={`rounded-full px-3 py-1 text-sm ${filter === "open" ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>Abiertas</Link>
          <Link href="/admin/general/denuncias?estado=all" className={`rounded-full px-3 py-1 text-sm ${filter === "all" ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>Todas</Link>
        </div>
        <p className="text-sm text-slate-600">
          Las envían los alumnos desde la página de un curso o el perfil de un instructor. Cada persona puede enviar hasta 5 por día.
        </p>
        {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Denuncia actualizada.</p>}
        {reports.length === 0 && <p className="card text-sm text-slate-500">No hay denuncias{filter === "open" ? " abiertas" : ""}.</p>}
        {reports.map((r) => (
          <article key={r.id} className="card space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[r.status]}`}>{REPORT_STATUS_LABEL[r.status]}</span>
              <span className="font-semibold">{r.target_type === "course" ? "Curso" : "Instructor"}:</span>
              <span>{r.target_label || r.target_id}</span>
              {(openCount.get(r.target_id) ?? 0) > 1 && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{openCount.get(r.target_id)} denuncias abiertas</span>
              )}
              <span className="ml-auto text-slate-500"><LocalTime value={r.created_at} short /></span>
            </div>
            <p className="text-sm"><strong>Motivo:</strong> {REASON_LABEL[r.reason] ?? r.reason}</p>
            {r.details && <p className="whitespace-pre-line rounded-lg bg-slate-50 p-3 text-sm">{r.details}</p>}
            {r.admin_note && <p className="text-sm text-slate-600"><strong>Nota:</strong> {r.admin_note}</p>}
            <form action={resolveReport} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={r.id} />
              <input className="input min-w-0 flex-1" name="note" maxLength={1000} placeholder="Nota interna (qué hiciste)" defaultValue={r.admin_note} />
              {r.status === "open" ? (
                <>
                  <button className="btn" name="status" value="reviewed">Atendida</button>
                  <button className="btn-secondary" name="status" value="dismissed">Descartar</button>
                </>
              ) : (
                <button className="btn-light" name="status" value="open">Reabrir</button>
              )}
            </form>
          </article>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold">Calidad de los instructores</h2>
        <p className="text-sm text-slate-600">
          Se marca para revisión quien tiene calificación promedio menor a 3 con 10 reseñas o más, o más del 10% de ventas reembolsadas con 10 ventas o más.
          Si corresponde, suspende su registro desde la pestaña Registros.
        </p>
        <p className="text-sm font-semibold">{flagged.length === 0 ? "Ningún instructor marcado." : `${flagged.length} instructor(es) para revisar.`}</p>
        {quality.length > 0 && (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr>
                  <th className="p-3">Instructor</th><th className="p-3">Empresa</th><th className="p-3 text-right">Reseñas</th>
                  <th className="p-3 text-right">Promedio</th><th className="p-3 text-right">Ventas</th><th className="p-3 text-right">Reembolsos</th><th className="p-3">Estado</th>
                </tr>
              </thead>
              <tbody>
                {quality.map((q) => (
                  <tr key={`${q.tenant_id}-${q.user_id}`} className={`border-t border-slate-100 ${q.flagged ? "bg-red-50" : ""}`}>
                    <td className="p-3 font-semibold">{q.display_name}</td>
                    <td className="p-3">{q.tenant_name}</td>
                    <td className="p-3 text-right">{q.reviews}</td>
                    <td className="p-3 text-right">{q.rating_avg ?? "—"}</td>
                    <td className="p-3 text-right">{q.sales}</td>
                    <td className="p-3 text-right">{q.refunds}{q.refund_rate !== null && ` (${Math.round(Number(q.refund_rate) * 100)}%)`}</td>
                    <td className="p-3">{q.flagged ? <span className="font-semibold text-red-700">Revisar</span> : <span className="text-slate-500">Bien</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
