import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { DailyChart, DailyTable, ShareList } from "@/components/daily-chart";
import { LocalTime } from "@/components/local-time";
import { num, pct, type AppError, type DailyRow, type Overview, type Traffic } from "@/lib/admin-panel";

function Stat({ label, value, note, href, alert }: { label: string; value: string; note?: string; href?: string; alert?: boolean }) {
  const body = (
    <div className={`card h-full ${alert ? "ring-2 ring-red-300" : ""}`}>
      <p className="text-sm font-semibold text-slate-500">{label}</p>
      <p className={`mt-1 text-3xl font-bold ${alert ? "text-red-700" : "text-slate-900"}`}>{value}</p>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
  return href ? <Link href={href} className="block hover:opacity-90">{body}</Link> : body;
}

export default async function GeneralDashboard() {
  const { supabase } = await requireSuperAdmin();
  const [overviewRes, dailyRes, trafficRes, errorsRes, reviewRes, pendingRes] = await Promise.all([
    supabase.rpc("admin_overview"),
    supabase.rpc("admin_daily", { p_days: 30 }),
    supabase.rpc("admin_traffic", { p_days: 30, p_tenant: null }),
    supabase.from("app_errors").select("id, source, message, path, created_at, resolved, tenants(name)").eq("resolved", false).order("created_at", { ascending: false }).limit(5),
    supabase.from("courses").select("id, title, tenants!courses_tenant_id_fkey(name)").eq("review_status", "review").limit(10),
    supabase.from("instructors").select("user_id, display_name, tenants(name)").eq("status", "pending").limit(10),
  ]);

  if (overviewRes.error) {
    return (
      <div className="card text-sm">
        <p className="font-semibold text-red-700">No se pudo cargar el panel.</p>
        <p className="mt-1 text-slate-600">Si es la primera vez, ejecuta <code>supabase/panel.sql</code> en el editor SQL de Supabase. Detalle: {overviewRes.error.message}</p>
      </div>
    );
  }

  const o = overviewRes.data as Overview;
  const daily = (dailyRes.data ?? []) as DailyRow[];
  const traffic = (trafficRes.data ?? { pages: [], referrers: [], devices: [], tenants: [], courses: [] }) as Traffic;
  const errors = (errorsRes.data ?? []) as unknown as AppError[];
  const inReview = (reviewRes.data ?? []) as unknown as { id: string; title: string; tenants: { name: string } | null }[];
  const pendingInstructors = (pendingRes.data ?? []) as unknown as { user_id: string; display_name: string; tenants: { name: string } | null }[];
  const todo = inReview.length + pendingInstructors.length;

  return (
    <div className="space-y-8">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Usuarios" value={num(o.users)} note={`+${num(o.users_7d)} en 7 días · +${num(o.users_30d)} en 30 días`} href="/admin/general/usuarios" />
        <Stat label="Alumnos activos (7 días)" value={num(o.active_7d)} note={`${num(o.lessons_done_7d)} lecciones completadas`} />
        <Stat label="Visitas hoy" value={num(o.views_today)} note={`${num(o.views_7d)} en 7 días · ${num(o.visitors_7d)} visitantes`} href="/admin/general/trafico" />
        <Stat label="Errores (24 horas)" value={num(o.errors_24h)} note={`${num(o.errors_open)} sin resolver`} href="/admin/general/errores" alert={o.errors_open > 0} />
        <Stat label="Empresas" value={num(o.tenants)} note={`${num(o.tenants_active)} activas`} href="/admin/empresas" />
        <Stat label="Cursos publicados" value={num(o.courses_published)} note={`${num(o.courses_draft)} borradores · ${num(o.courses_review)} en revisión`} href="/admin/general/cursos" />
        <Stat label="Instructores" value={num(o.instructors_approved)} note={`${num(o.instructors_pending)} esperando aprobación`} />
        <Stat label="Inscripciones" value={num(o.enrollments)} note={`+${num(o.enrollments_30d)} en 30 días`} />
        <Stat label="Certificados vigentes" value={num(o.certificates)} note={`+${num(o.certificates_30d)} en 30 días`} />
        <Stat
          label="Exámenes (30 días)"
          value={num(o.exam_attempts_30d)}
          note={`${num(o.exam_passed_30d)} aprobados (${pct(o.exam_passed_30d, o.exam_attempts_30d)} %)`}
        />
      </section>

      {todo > 0 && (
        <section className="card border-l-4 border-amber-400">
          <h2 className="font-bold">Por atender</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {inReview.map((c) => (
              <li key={c.id}>Curso en revisión: <strong>{c.title}</strong> <span className="text-slate-500">({c.tenants?.name})</span></li>
            ))}
            {pendingInstructors.map((i) => (
              <li key={i.user_id}>Instructor por aprobar: <strong>{i.display_name}</strong> <span className="text-slate-500">({i.tenants?.name})</span></li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Se aprueban en Revisión, desde el sitio de cada empresa.</p>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg font-bold">Últimos 30 días</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <DailyChart rows={daily} metric="views" label="Visitas" />
          <DailyChart rows={daily} metric="signups" label="Registros" />
          <DailyChart rows={daily} metric="enrollments" label="Inscripciones" />
          <DailyChart rows={daily} metric="errors" label="Errores" color="#ec4647" />
        </div>
        <div className="mt-4"><DailyTable rows={daily} /></div>
      </section>

      <section className="grid gap-6 lg:grid-cols-3">
        <div className="card">
          <h2 className="mb-3 font-bold">Cursos con más alumnos</h2>
          <ShareList
            items={traffic.courses.map((c) => ({ label: `${c.title} · ${c.tenant}`, value: c.enrollments, note: c.recent ? `(+${c.recent})` : undefined }))}
            empty="Todavía no hay inscripciones."
          />
        </div>
        <div className="card">
          <h2 className="mb-3 font-bold">Páginas más vistas</h2>
          <ShareList items={traffic.pages.slice(0, 8).map((p) => ({ label: p.path, value: p.views }))} empty="Todavía no hay visitas registradas." />
          <Link href="/admin/general/trafico" className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline">Ver todo el tráfico</Link>
        </div>
        <div className="card">
          <h2 className="mb-3 font-bold">Errores sin resolver</h2>
          {errors.length === 0 ? (
            <p className="text-sm text-slate-500">Ninguno. Todo en orden.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {errors.map((e) => (
                <li key={e.id} className="border-b border-slate-100 pb-2">
                  <p className="line-clamp-2 font-medium text-red-700">{e.message}</p>
                  <p className="text-xs text-slate-500">{e.source} · {e.path ?? "—"} · <LocalTime value={e.created_at} short /></p>
                </li>
              ))}
            </ul>
          )}
          <Link href="/admin/general/errores" className="mt-3 inline-block text-sm font-semibold text-brand-700 hover:underline">Ir al monitor de errores</Link>
        </div>
      </section>
    </div>
  );
}
