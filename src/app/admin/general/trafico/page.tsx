import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { DailyChart, DailyTable, ShareList } from "@/components/daily-chart";
import { DEVICE_LABEL, num, parseDays, pct, type DailyRow, type Traffic } from "@/lib/admin-panel";

export const metadata = { title: "Tráfico" };

export default async function TrafficPage({ searchParams }: PageProps<"/admin/general/trafico">) {
  const { supabase } = await requireSuperAdmin();
  const sp = await searchParams;
  const days = parseDays(sp.dias);
  const tenant = typeof sp.empresa === "string" && /^[0-9a-f-]{36}$/i.test(sp.empresa) ? sp.empresa : null;
  const [dailyRes, trafficRes, tenantsRes] = await Promise.all([
    supabase.rpc("admin_daily", { p_days: days }),
    supabase.rpc("admin_traffic", { p_days: days, p_tenant: tenant }),
    supabase.from("tenants").select("id, name").order("name"),
  ]);
  const daily = (dailyRes.data ?? []) as DailyRow[];
  const t = (trafficRes.data ?? { pages: [], referrers: [], devices: [], tenants: [], courses: [] }) as Traffic;
  const tenants = (tenantsRes.data ?? []) as { id: string; name: string }[];
  const totalViews = t.devices.reduce((a, d) => a + d.views, 0);
  const link = (d: number) => `/admin/general/trafico?dias=${d}${tenant ? `&empresa=${tenant}` : ""}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm font-semibold text-slate-600">Periodo:</span>
        {[7, 30, 90].map((d) => (
          <Link key={d} href={link(d)} className={`rounded-full px-3 py-1 text-sm font-semibold ${d === days ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>
            {d} días
          </Link>
        ))}
        <form className="ml-auto flex items-center gap-2" action="/admin/general/trafico">
          <input type="hidden" name="dias" value={days} />
          <select name="empresa" defaultValue={tenant ?? ""} className="input w-auto py-1 text-sm">
            <option value="">Todas las empresas</option>
            {tenants.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <button className="btn-light">Filtrar</button>
        </form>
      </div>
      {trafficRes.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{trafficRes.error.message}</p>}

      <div className="grid gap-4 sm:grid-cols-2">
        <DailyChart rows={daily} metric="views" label="Visitas por día (todas las empresas)" />
        <DailyChart rows={daily} metric="visitors" label="Visitantes distintos por día" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-bold">Páginas más vistas</h2>
          <ShareList items={t.pages.map((p) => ({ label: p.path, value: p.views, note: `(${num(p.visitors)} pers.)` }))} empty="Sin visitas en este periodo." />
        </div>
        <div className="space-y-6">
          <div className="card">
            <h2 className="mb-3 font-bold">De dónde llegan</h2>
            <ShareList items={t.referrers.map((r) => ({ label: r.referrer, value: r.views }))} empty="Sin datos." />
          </div>
          <div className="card">
            <h2 className="mb-3 font-bold">Dispositivos</h2>
            <ShareList
              items={t.devices.map((d) => ({ label: DEVICE_LABEL[d.device] ?? d.device, value: d.views, note: `(${pct(d.views, totalViews)} %)` }))}
              empty="Sin datos."
            />
          </div>
          {!tenant && (
            <div className="card">
              <h2 className="mb-3 font-bold">Por empresa</h2>
              <ShareList items={t.tenants.map((x) => ({ label: x.name, value: x.views, note: `(${num(x.visitors)} pers.)` }))} empty="Sin datos." />
            </div>
          )}
        </div>
      </div>
      <DailyTable rows={daily} />
      <p className="text-xs text-slate-500">
        Se cuentan las páginas abiertas en el navegador (sin el panel de administración). Cada navegador lleva un identificador anónimo; no se guardan correos ni datos personales. Los días se cuentan en hora UTC.
      </p>
    </div>
  );
}
