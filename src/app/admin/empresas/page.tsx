import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { addDomain, createTenant, removeDomain, setTenantActive } from "../empresa/actions";

export const metadata = { title: "Empresas" };

type TenantRow = {
  id: string;
  slug: string;
  name: string;
  active: boolean;
  created_at: string;
  tenant_domains: { domain: string }[];
  memberships: { count: number }[];
  courses: { count: number }[];
  course_licenses: { count: number }[];
};

export default async function TenantsAdmin({ searchParams }: PageProps<"/admin/empresas">) {
  const { supabase } = await requireSuperAdmin();
  const sp = await searchParams;
  const { data } = await supabase
    .from("tenants")
    .select("id, slug, name, active, created_at, tenant_domains(domain), memberships(count), courses!courses_tenant_id_fkey(count), course_licenses(count)")
    .order("created_at");
  const tenants = (data ?? []) as unknown as TenantRow[];
  const root = process.env.ROOT_DOMAIN;

  return (
    <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
      <div>
        <h1 className="text-2xl font-bold">Empresas</h1>
        <p className="mt-1 text-sm text-slate-600">Cada empresa tiene su propio sitio, marca, cursos, alumnos y certificados.</p>
        {typeof sp.ok === "string" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Empresa creada. Recuerda agregar su dominio también en Vercel (Settings → Domains).</p>}
        {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
        <ul className="mt-4 space-y-3">
          {tenants.map((t) => (
            <li key={t.id} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">{t.name} <span className="font-normal text-slate-500">({t.slug})</span></p>
                  <p className="text-sm text-slate-500">{t.memberships[0]?.count ?? 0} miembros · {t.courses[0]?.count ?? 0} cursos propios ·{" "}
                    <Link href={`/admin/empresas/${t.id}/cursos`} className="font-semibold text-brand-700 hover:underline">
                      {t.course_licenses[0]?.count ?? 0} del catálogo
                    </Link>
                  </p>
                </div>
                <form action={setTenantActive}>
                  <input type="hidden" name="tenant_id" value={t.id} />
                  <input type="hidden" name="active" value={t.active ? "0" : "1"} />
                  <button className={`rounded-full px-3 py-1 text-xs font-semibold ${t.active ? "bg-brand-100 text-brand-700" : "bg-red-100 text-red-700"}`} title="Cambiar estado">
                    {t.active ? "Activa" : "Suspendida"}
                  </button>
                </form>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {root && <span className="rounded bg-slate-100 px-2 py-1 font-mono">{t.slug}.{root}</span>}
                {t.tenant_domains.map((d) => (
                  <form key={d.domain} action={removeDomain} className="flex items-center gap-1 rounded bg-slate-100 px-2 py-1">
                    <a className="font-mono hover:underline" href={`https://${d.domain}`} target="_blank" rel="noreferrer">{d.domain}</a>
                    <input type="hidden" name="domain" value={d.domain} />
                    <button className="text-red-600" title="Quitar dominio">×</button>
                  </form>
                ))}
              </div>
              <form action={addDomain} className="flex gap-2">
                <input type="hidden" name="tenant_id" value={t.id} />
                <input className="input" name="domain" placeholder="cursos.empresa.com" required />
                <button className="btn-secondary whitespace-nowrap">Agregar dominio</button>
              </form>
            </li>
          ))}
        </ul>
      </div>
      <form action={createTenant} className="card h-fit space-y-3">
        <h2 className="font-bold">Nueva empresa</h2>
        <div><label className="label" htmlFor="name">Nombre</label><input className="input" id="name" name="name" required /></div>
        <div><label className="label" htmlFor="slug">Dirección interna</label><input className="input" id="slug" name="slug" required placeholder="acme" pattern="[a-z0-9-]+" /></div>
        <div><label className="label" htmlFor="domain">Dominio (opcional)</label><input className="input" id="domain" name="domain" placeholder="acme-cursos.vercel.app" /></div>
        <div><label className="label" htmlFor="admin_email">Correo del administrador (opcional)</label><input className="input" id="admin_email" name="admin_email" type="email" /><p className="mt-1 text-xs text-slate-500">Si ya tiene cuenta, queda como administrador. Si no, agrégalo después desde &quot;Mi empresa&quot; en el sitio de la empresa.</p></div>
        <button className="btn w-full">Crear empresa</button>
      </form>
    </div>
  );
}
