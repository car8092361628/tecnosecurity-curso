import Link from "next/link";
import { LocalTime } from "@/components/local-time";
import { requireSuperAdmin } from "@/lib/auth";

export const metadata = { title: "Auditoría" };

type Entry = { id: number; created_at: string; actor: string | null; tenant_id: string | null; entity: string; entity_id: string; action: "insert" | "update" | "delete"; changes: Record<string, unknown> };

const ENTITIES: Record<string, string> = {
  memberships: "Roles",
  profiles: "Superadministradores",
  instructors: "Instructores",
  certificates: "Certificados",
  payouts: "Pagos a instructores",
  payments: "Transferencias",
  coupons: "Cupones",
  courses: "Cursos",
  tenants: "Empresas",
};
const ACTIONS = { insert: "Creó", update: "Cambió", delete: "Eliminó" };
const PAGE_SIZE = 100;
const UUID = /^[0-9a-f-]{36}$/;

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "vacío" : v === true ? "sí" : v === false ? "no" : String(v));

export default async function AuditPage({ searchParams }: PageProps<"/admin/general/auditoria">) {
  const sp = await searchParams;
  const { supabase } = await requireSuperAdmin();
  const entity = typeof sp.tipo === "string" && sp.tipo in ENTITIES ? sp.tipo : "";
  const before = Number(typeof sp.antes === "string" ? sp.antes : 0) || 0;

  let query = supabase.from("audit_log").select("id, created_at, actor, tenant_id, entity, entity_id, action, changes").order("id", { ascending: false }).limit(PAGE_SIZE);
  if (entity) query = query.eq("entity", entity);
  if (before) query = query.lt("id", before);
  const { data, error } = await query;
  const rows = (data ?? []) as Entry[];

  // Personas mencionadas: quien hizo el cambio y a quién afecta.
  const people = [...new Set(rows.flatMap((r) => [r.actor, r.changes.user_id, r.changes.instructor_id, r.changes.handled_by, ["memberships", "profiles", "instructors"].includes(r.entity) ? r.entity_id : null]).flat().filter((v): v is string => typeof v === "string" && UUID.test(v)))];
  const [{ data: profiles }, { data: tenants }] = await Promise.all([
    people.length ? supabase.from("profiles").select("id, first_name, last_name").in("id", people) : Promise.resolve({ data: [] }),
    supabase.from("tenants").select("id, name"),
  ]);
  const nameOf = new Map((profiles ?? []).map((p) => [p.id as string, `${p.first_name} ${p.last_name}`.trim() || "Sin nombre"]));
  const tenantOf = new Map((tenants ?? []).map((t) => [t.id as string, t.name as string]));
  const value = (v: unknown) => (typeof v === "string" && nameOf.has(v) ? nameOf.get(v)! : show(v));
  const chip = (active: boolean) => `rounded-full px-3 py-1 text-sm ${active ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Quién cambió roles, certificados, pagos, comisiones, cupones y publicación de cursos. Se anota solo y nadie puede editarlo ni borrarlo desde la plataforma.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/general/auditoria" className={chip(!entity)}>Todo</Link>
        {Object.entries(ENTITIES).map(([k, label]) => <Link key={k} href={`/admin/general/auditoria?tipo=${k}`} className={chip(entity === k)}>{label}</Link>)}
      </div>
      {error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Falta ejecutar supabase/06_revision_auditoria_y_archivos.sql en Supabase.</p>}
      <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white text-sm">
        {rows.map((r) => (
          <li key={r.id} className="space-y-1 p-3">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                <strong>{r.actor ? nameOf.get(r.actor) ?? "Cuenta eliminada" : "Sistema"}</strong> · {ACTIONS[r.action]} en {ENTITIES[r.entity] ?? r.entity}
                {r.tenant_id && <span className="text-slate-500"> · {tenantOf.get(r.tenant_id) ?? "Empresa eliminada"}</span>}
              </span>
              <span className="text-slate-500"><LocalTime value={r.created_at} /></span>
            </p>
            <p className="break-words text-slate-600">
              {nameOf.has(r.entity_id) && !("user_id" in r.changes) && <>{nameOf.get(r.entity_id)}: </>}
              {Object.entries(r.changes)
                .map(([k, v]) => (Array.isArray(v) ? `${k}: ${value(v[0])} → ${value(v[1])}` : `${k}: ${value(v)}`))
                .join(" · ") || "Sin detalles"}
            </p>
          </li>
        ))}
        {!rows.length && !error && <li className="p-4 text-slate-500">Todavía no hay cambios registrados.</li>}
      </ul>
      {rows.length === PAGE_SIZE && (
        <Link className="btn-secondary" href={`/admin/general/auditoria?${new URLSearchParams({ ...(entity && { tipo: entity }), antes: String(rows[rows.length - 1].id) })}`}>Ver anteriores</Link>
      )}
    </div>
  );
}
