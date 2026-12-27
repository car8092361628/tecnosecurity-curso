import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { deleteLead, updateLead } from "../actions";

export const metadata = { title: "Solicitudes de empresas" };

type Lead = {
  id: number;
  name: string;
  company: string;
  email: string;
  phone: string;
  country: string;
  employees: string;
  message: string;
  status: "nuevo" | "contactado" | "cerrado";
  notes: string;
  created_at: string;
  tenants: { name: string } | null;
};

const STATUS: Record<Lead["status"], string> = {
  nuevo: "bg-amber-100 text-amber-900",
  contactado: "bg-brand-50 text-brand-700",
  cerrado: "bg-slate-100 text-slate-600",
};

export default async function LeadsPage({ searchParams }: PageProps<"/admin/general/solicitudes">) {
  const sp = await searchParams;
  const filter = typeof sp.estado === "string" && sp.estado in STATUS ? (sp.estado as Lead["status"]) : null;
  const { supabase } = await requireSuperAdmin();
  let query = supabase
    .from("sales_leads")
    .select("id, name, company, email, phone, country, employees, message, status, notes, created_at, tenants(name)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (filter) query = query.eq("status", filter);
  const { data, error } = await query;
  const leads = (data ?? []) as unknown as Lead[];
  const backTo = filter ? `/admin/general/solicitudes?estado=${filter}` : "/admin/general/solicitudes";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Mostrar:</span>
        {[["", "Todas"], ["nuevo", "Nuevas"], ["contactado", "Contactadas"], ["cerrado", "Cerradas"]].map(([v, label]) => (
          <a
            key={v}
            href={v ? `/admin/general/solicitudes?estado=${v}` : "/admin/general/solicitudes"}
            className={`rounded-full px-3 py-1 ${(filter ?? "") === v ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`}
          >
            {label}
          </a>
        ))}
      </div>

      {error ? (
        <p className="card text-sm text-amber-900">Falta ejecutar <code>supabase/contacto.sql</code> en Supabase para ver las solicitudes.</p>
      ) : leads.length === 0 ? (
        <p className="card text-sm text-slate-600">Todavía no hay solicitudes. Comparte la página <a className="text-brand-700 underline" href="/empresas">/empresas</a> con empresas interesadas.</p>
      ) : (
        leads.map((l) => (
          <div key={l.id} className="card space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-bold">{l.company} <span className="font-normal text-slate-500">· {l.name}</span></p>
                <p className="text-sm">
                  <a className="text-brand-700 underline" href={`mailto:${l.email}`}>{l.email}</a>
                  {l.phone && <> · {l.phone}</>}
                  {l.country && <> · {l.country}</>}
                  {l.employees && <> · {l.employees} personas</>}
                </p>
                <p className="text-xs text-slate-500"><LocalTime value={l.created_at} short />{l.tenants?.name && <> · desde {l.tenants.name}</>}</p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[l.status]}`}>{l.status}</span>
            </div>
            {l.message && <p className="whitespace-pre-line text-sm text-slate-700">{l.message}</p>}
            <form action={updateLead} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={l.id} />
              <input type="hidden" name="back" value={backTo} />
              <div className="min-w-48 flex-1">
                <label className="label" htmlFor={`notes-${l.id}`}>Notas internas</label>
                <input className="input" id={`notes-${l.id}`} name="notes" maxLength={2000} defaultValue={l.notes} />
              </div>
              <select className="input w-auto" name="status" defaultValue={l.status} aria-label="Estado">
                <option value="nuevo">Nuevo</option>
                <option value="contactado">Contactado</option>
                <option value="cerrado">Cerrado</option>
              </select>
              <button className="btn-secondary">Guardar</button>
            </form>
            <form action={deleteLead}>
              <input type="hidden" name="id" value={l.id} />
              <input type="hidden" name="back" value={backTo} />
              <button className="text-xs text-red-700 hover:underline">Borrar solicitud</button>
            </form>
          </div>
        ))
      )}
    </div>
  );
}
