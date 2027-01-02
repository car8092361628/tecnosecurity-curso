import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { addDomain, createTenant, removeDomain, setTenantActive, updateTenantIdentity } from "../empresa/actions";
import { supabaseAuthConfigured, vercelConfigured, vercelDomainStatus, type DomainStatus } from "@/lib/domains";
import { ownBackend } from "@/lib/supabase/browser";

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
type IdentityRow = { tenant_id: string; legal_name: string; id_type: string; id_number: string };

export default async function TenantsAdmin({ searchParams }: PageProps<"/admin/empresas">) {
  const { supabase } = await requireSuperAdmin();
  const sp = await searchParams;
  const { data } = await supabase
    .from("tenants")
    .select("id, slug, name, active, created_at, tenant_domains(domain), memberships(count), courses!courses_tenant_id_fkey(count), course_licenses(count)")
    .order("created_at");
  const tenants = (data ?? []) as unknown as TenantRow[];
  // Los datos fiscales no se leen de la tabla pública: la función los entrega solo al administrador.
  const { data: idData, error: idError } = await supabase.rpc("tenant_private");
  const identities = new Map(((idData ?? []) as IdentityRow[]).map((r) => [r.tenant_id, r]));
  const root = process.env.ROOT_DOMAIN;
  const autoVercel = ownBackend || vercelConfigured();
  const autoSupabase = ownBackend || supabaseAuthConfigured();
  const allDomains = tenants.flatMap((t) => t.tenant_domains.map((d) => d.domain));
  const statuses = new Map<string, DomainStatus | null>(
    await Promise.all(allDomains.map(async (d) => [d, await vercelDomainStatus(d)] as const)),
  );

  return (
    <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
      <div>
        <h1 className="text-2xl font-bold">Empresas</h1>
        <p className="mt-1 text-sm text-slate-600">Cada empresa tiene su propio sitio, marca, cursos, alumnos y certificados.</p>
        {typeof sp.ok === "string" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Empresa creada.</p>}
        {ownBackend && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Después de agregar o quitar un dominio aquí, haz lo mismo en Cloudflare: Workers &amp; Pages → tecnosecurity-curso → Domains. El dominio debe estar en la misma cuenta de Cloudflare.
          </p>
        )}
        {(!autoVercel || !autoSupabase) && (
          <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            <p className="font-semibold">Al agregar un dominio, falta hacer a mano:</p>
            <ul className="mt-1 list-disc pl-5">
              {!autoVercel && <li>Agregarlo en Vercel (Settings → Domains). Para hacerlo solo, configura VERCEL_API_TOKEN y VERCEL_PROJECT_ID.</li>}
              {!autoSupabase && <li>Agregar https://dominio/** en Supabase (Authentication → URL Configuration → Redirect URLs). Para hacerlo solo, configura SUPABASE_ACCESS_TOKEN.</li>}
            </ul>
          </div>
        )}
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
                <div className="flex items-center gap-2">
                <a href={`/e/${t.slug}?next=/admin/empresa`} className="rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold hover:bg-slate-50" title="Abrir su sitio con permisos de administrador">Entrar a su sitio</a>
                <form action={setTenantActive}>
                  <input type="hidden" name="tenant_id" value={t.id} />
                  <input type="hidden" name="active" value={t.active ? "0" : "1"} />
                  <button className={`rounded-full px-3 py-1 text-xs font-semibold ${t.active ? "bg-brand-100 text-brand-700" : "bg-red-100 text-red-700"}`} title="Cambiar estado">
                    {t.active ? "Activa" : "Suspendida"}
                  </button>
                </form>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {root && <span className="rounded bg-slate-100 px-2 py-1 font-mono">{t.slug}.{root}</span>}
              </div>
              {t.tenant_domains.length > 0 && (
                <ul className="space-y-2 text-sm">
                  {t.tenant_domains.map((d) => {
                    const st = statuses.get(d.domain);
                    const sub = d.domain.split(".")[0];
                    return (
                      <li key={d.domain} className="rounded-lg border border-slate-200 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <a className="font-mono font-semibold hover:underline" href={`https://${d.domain}`} target="_blank" rel="noreferrer">{d.domain}</a>
                          <div className="flex items-center gap-2">
                            {st && (st.ready
                              ? <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-700">Conectado</span>
                              : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Esperando DNS</span>)}
                            <form action={removeDomain}>
                              <input type="hidden" name="domain" value={d.domain} />
                              <button className="text-xs text-red-600 hover:underline" title="Quitar dominio">Quitar</button>
                            </form>
                          </div>
                        </div>
                        {st && !st.ready && (
                          <div className="mt-2 space-y-1 text-xs text-slate-600">
                            <p>La empresa debe crear en su DNS (si usa Cloudflare, con la nube gris &quot;DNS only&quot;):</p>
                            <p>Si es un subdominio: <span className="font-mono">CNAME {sub} → {st.cname}</span></p>
                            <p>Si es el dominio principal: <span className="font-mono">A @ → {st.ipv4}</span></p>
                            {st.verification.map((v) => (
                              <p key={v.domain + v.value}>Y para verificarlo: <span className="font-mono break-all">{v.type} {v.domain} → {v.value}</span></p>
                            ))}
                            <p>El estado se actualiza al recargar esta página; el certificado se emite solo unos minutos después.</p>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {!idError && (
                <details className="rounded-lg border border-slate-200 p-3 text-sm">
                  <summary className="cursor-pointer font-semibold">
                    Identificación en certificados:{" "}
                    <span className="font-normal text-slate-600">
                      {identities.get(t.id)?.id_number ? `${identities.get(t.id)?.id_type} ${identities.get(t.id)?.id_number}` : "sin cargar"}
                    </span>
                  </summary>
                  <form action={updateTenantIdentity} className="mt-3 grid gap-2 sm:grid-cols-[2fr_1fr_1.5fr_auto]">
                    <input type="hidden" name="tenant_id" value={t.id} />
                    <input className="input" name="legal_name" placeholder="Razón social" defaultValue={identities.get(t.id)?.legal_name ?? ""} />
                    <select className="input" name="id_type" defaultValue={identities.get(t.id)?.id_type || "RNC"}>
                      {["RNC", "NIT", "CI", "RUC", "RUT", "CUIT", "RFC", "NIF", "OTRO"].map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                    <input className="input" name="id_number" placeholder="Número" defaultValue={identities.get(t.id)?.id_number ?? ""} />
                    <button className="btn-secondary">Guardar</button>
                  </form>
                  <p className="mt-2 text-xs text-slate-500">Sale en el PDF del certificado y en la página de verificación. Al aprobar la solicitud de una empresa se copia sola.</p>
                </details>
              )}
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
        <div><label className="label" htmlFor="domain">Dominio (opcional)</label><input className="input" id="domain" name="domain" placeholder="cursos.empresa.com" /></div>
        <div><label className="label" htmlFor="admin_email">Correo del administrador (opcional)</label><input className="input" id="admin_email" name="admin_email" type="email" /><p className="mt-1 text-xs text-slate-500">Si ya tiene cuenta, queda como administrador. Si no, agrégalo después desde &quot;Mi empresa&quot; en el sitio de la empresa.</p></div>
        <button className="btn w-full">Crear empresa</button>
      </form>
    </div>
  );
}
