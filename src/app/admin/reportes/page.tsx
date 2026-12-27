import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { loadReport, percent, readFilters, STATUS, statusOf } from "@/lib/report";
import { assignableCourses } from "@/lib/tenant-admin";

export const metadata = { title: "Informe de avance" };

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

export default async function ReportPage({ searchParams }: PageProps<"/admin/reportes">) {
  const { supabase, tenant } = await requireAdmin();
  const filters = readFilters(await searchParams);
  const [rows, courses, { data: groups }] = await Promise.all([
    loadReport(supabase, tenant.id, filters),
    assignableCourses(supabase, tenant.id),
    supabase.from("groups").select("name").eq("tenant_id", tenant.id).order("name"),
  ]);
  const people = new Set(rows.map((r) => r.user_id)).size;
  const approved = rows.filter((r) => statusOf(r) === "aprobado").length;
  const avg = rows.length ? Math.round(rows.reduce((s, r) => s + percent(r), 0) / rows.length) : 0;
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Informe de avance</h1>
          <p className="mt-1 text-sm text-slate-600">Cómo va cada persona de {tenant.name} en cada curso.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/formacion" className="btn-secondary">Formación de las personas</Link>
          <a href={`/admin/reportes/csv${query ? `?${query}` : ""}`} className="btn">Descargar CSV (Excel)</a>
        </div>
      </div>

      <form className="card flex flex-wrap items-end gap-3" action="/admin/reportes">
        <div>
          <label className="label" htmlFor="curso">Curso</label>
          <select className="input" id="curso" name="curso" defaultValue={filters.curso}>
            <option value="">Todos</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="grupo">Grupo</label>
          <select className="input" id="grupo" name="grupo" defaultValue={filters.grupo}>
            <option value="">Todos</option>
            {(groups ?? []).map((g) => <option key={g.name} value={g.name}>{g.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="estado">Estado</label>
          <select className="input" id="estado" name="estado" defaultValue={filters.estado}>
            <option value="">Todos</option>
            {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <button className="btn-secondary">Filtrar</button>
        {query && <Link href="/admin/reportes" className="text-sm font-semibold text-brand-700">Quitar filtros</Link>}
      </form>

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Personas", people],
          ["Inscripciones", rows.length],
          ["Avance promedio", `${avg}%`],
          ["Aprobados", approved],
        ].map(([label, value]) => (
          <div key={label} className="card">
            <p className="text-sm text-slate-500">{label}</p>
            <p className="text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2">Persona</th>
              <th className="px-3 py-2">Grupo</th>
              <th className="px-3 py-2">Curso</th>
              <th className="px-3 py-2">Avance</th>
              <th className="px-3 py-2">Examen</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2">Última actividad</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const st = statusOf(r);
              return (
                <tr key={`${r.user_id}-${r.course_id}`}>
                  <td className="px-3 py-2"><p className="font-medium">{[r.first_name, r.last_name].filter(Boolean).join(" ") || r.email}</p><p className="text-xs text-slate-500">{r.email}</p></td>
                  <td className="px-3 py-2">{r.groups || <span className="text-slate-400">—</span>}</td>
                  <td className="px-3 py-2">{r.course_title}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-brand-500" style={{ width: `${percent(r)}%` }} /></div>
                      <span className="text-xs text-slate-600">{r.lessons_done}/{r.lessons_total}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2">{r.best_score === null ? "—" : `${r.best_score}%`}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${st === "aprobado" ? "bg-brand-100 text-brand-700" : st === "sin_empezar" ? "bg-slate-100 text-slate-600" : "bg-amber-100 text-amber-800"}`}>{STATUS[st]}</span>
                    {r.certificate_code && <Link href={`/verificar/${r.certificate_code}`} className="ml-2 text-xs font-semibold text-brand-700">Certificado</Link>}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{date(r.last_activity)}</td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td className="px-3 py-6 text-center text-slate-500" colSpan={7}>No hay inscripciones con estos filtros.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
