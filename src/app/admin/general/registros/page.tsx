import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { isEmailConfigured } from "@/lib/email";
import { getSettingBool } from "@/lib/validaciones";
import { setPlatformSetting } from "../denuncias/actions";
import { COUNTRIES, KIND_LABEL, STATUS_CLASS, STATUS_LABEL, countryName, type Application, type ApplicationStatus } from "@/lib/registro";

export const metadata = { title: "Registros de empresas e instructores" };

type Row = Pick<Application, "id" | "kind" | "status" | "country" | "id_type" | "id_number" | "legal_name" | "trade_name" | "display_name" | "submitted_at" | "created_at">;

const STATUSES = Object.keys(STATUS_LABEL) as ApplicationStatus[];

export default async function RegistrationsPage({ searchParams }: PageProps<"/admin/general/registros">) {
  const sp = await searchParams;
  const pick = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const kind = ["company", "instructor"].includes(pick("tipo")) ? pick("tipo") : "";
  const raw = pick("estado");
  const status = raw === "all" || raw === "pending" || (STATUSES as string[]).includes(raw) ? raw : "pending";
  const country = COUNTRIES.some(([c]) => c === pick("pais")) ? pick("pais") : "";
  const { supabase } = await requireSuperAdmin();
  // Suspende a quien no revalidó sus datos 30 días después del vencimiento anual (si validaciones.sql ya se ejecutó).
  const [{ data: suspendedNow }, requireEmail] = await Promise.all([supabase.rpc("enforce_revalidation"), getSettingBool(supabase, "verify_contact_email")]);

  let query = supabase
    .from("applications")
    .select("id, kind, status, country, id_type, id_number, legal_name, trade_name, display_name, submitted_at, created_at")
    .neq("status", "draft")
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .limit(300);
  if (kind) query = query.eq("kind", kind);
  if (status === "pending") query = query.in("status", ["submitted", "in_review"]);
  else if (status !== "all") query = query.eq("status", status);
  if (country) query = query.eq("country", country);
  const [{ data, error }, { data: counts }] = await Promise.all([
    query,
    supabase.from("applications").select("status").neq("status", "draft"),
  ]);
  const rows = (data ?? []) as Row[];
  const tally = new Map<string, number>();
  for (const r of (counts ?? []) as { status: string }[]) tally.set(r.status, (tally.get(r.status) ?? 0) + 1);
  const pending = (tally.get("submitted") ?? 0) + (tally.get("in_review") ?? 0);

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ ...(kind && { tipo: kind }), estado: status, ...(country && { pais: country }), ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    const q = p.toString();
    return `/admin/general/registros${q ? `?${q}` : ""}`;
  };
  const chip = (active: boolean) => `rounded-full px-3 py-1 ${active ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Solicitudes de empresas que quieren su propio espacio y de instructores independientes. Revisa los documentos y decide.
      </p>
      {typeof suspendedNow === "number" && suspendedNow > 0 && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Se suspendieron {suspendedNow} cuenta(s) que no revalidaron sus datos a tiempo.</p>
      )}
      {sp.ok === "ajuste" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Ajuste guardado.</p>}
      <form action={setPlatformSetting} className="flex flex-wrap items-center gap-3 rounded-lg bg-white p-3 text-sm ring-1 ring-slate-200">
        <input type="hidden" name="key" value="verify_contact_email" />
        <input type="hidden" name="value" value={requireEmail ? "0" : "1"} />
        <span>
          Exigir verificar el correo de contacto con un código: <strong>{requireEmail ? "Sí" : "No"}</strong>
          {!isEmailConfigured() && <span className="text-amber-700"> · Falta configurar el envío de correos (RESEND_API_KEY y EMAIL_FROM en el servidor).</span>}
        </span>
        <button className="btn-light" disabled={!requireEmail && !isEmailConfigured()}>{requireEmail ? "Desactivar" : "Activar"}</button>
      </form>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Estado:</span>
        <Link href={href({ estado: "pending" })} className={chip(status === "pending")}>Por revisar ({pending})</Link>
        {(["approved", "needs_changes", "rejected", "suspended"] as ApplicationStatus[]).map((s) => (
          <Link key={s} href={href({ estado: s })} className={chip(status === s)}>{STATUS_LABEL[s]} ({tally.get(s) ?? 0})</Link>
        ))}
        <Link href={href({ estado: "all" })} className={chip(status === "all")}>Todas</Link>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Tipo:</span>
        <Link href={href({ tipo: "" })} className={chip(!kind)}>Todos</Link>
        <Link href={href({ tipo: "company" })} className={chip(kind === "company")}>Empresas</Link>
        <Link href={href({ tipo: "instructor" })} className={chip(kind === "instructor")}>Instructores</Link>
        <form className="ml-2 flex items-center gap-2" action="/admin/general/registros">
          {kind && <input type="hidden" name="tipo" value={kind} />}
          {status && <input type="hidden" name="estado" value={status} />}
          <select name="pais" defaultValue={country} className="input py-1">
            <option value="">Todos los países</option>
            {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select>
          <button className="btn-secondary py-1">Filtrar</button>
        </form>
      </div>

      {error ? (
        <p className="card text-sm text-amber-900">Falta ejecutar <code>supabase/registro.sql</code> en Supabase para ver los registros.</p>
      ) : rows.length === 0 ? (
        <p className="card text-sm text-slate-600">No hay solicitudes con estos filtros. Las personas se registran en <Link className="text-brand-700 underline" href="/registro">/registro</Link>.</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr><th className="p-3">Nombre</th><th className="p-3">Tipo</th><th className="p-3">Identificación</th><th className="p-3">Enviada</th><th className="p-3">Estado</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="p-3 font-semibold"><Link className="text-brand-700 hover:underline" href={`/admin/general/registros/${r.id}`}>{r.kind === "company" ? r.trade_name || r.legal_name || "(sin nombre)" : r.display_name || "(sin nombre)"}</Link></td>
                  <td className="p-3">{KIND_LABEL[r.kind]}</td>
                  <td className="p-3">{r.id_type} {r.id_number} · {countryName(r.country)}</td>
                  <td className="p-3">{r.submitted_at ? <LocalTime value={r.submitted_at} short /> : "—"}</td>
                  <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
