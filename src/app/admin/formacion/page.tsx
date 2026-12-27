import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { KIND_TITLE, recordSummary, type AcademicKind, type AcademicRecord } from "@/lib/academico";

export const metadata = { title: "Formación de las personas" };

type Member = { user_id: string; email: string; first_name: string; last_name: string; role: string };

export default async function TenantAcademicPage() {
  const { supabase, tenant } = await requireAdmin();
  const { data: membersData } = await supabase.rpc("tenant_members", { p_tenant: tenant.id });
  const members = (membersData ?? []) as Member[];
  const ids = members.map((m) => m.user_id);
  const { data, error } = ids.length
    ? await supabase
        .from("academic_records")
        .select("id, user_id, kind, level, title, institution, year, expires_on, start_date, end_date, verified")
        .in("user_id", ids)
        .order("kind")
    : { data: [], error: null };
  const records = (data ?? []) as Pick<AcademicRecord, "id" | "user_id" | "kind" | "level" | "title" | "institution" | "year" | "expires_on" | "start_date" | "end_date" | "verified">[];
  const withRecords = members.filter((m) => records.some((r) => r.user_id === m.user_id));

  return (
    <div className="space-y-4">
      <Link href="/admin/reportes" className="text-sm text-brand-700 hover:underline">← Informes</Link>
      <h1 className="text-2xl font-bold">Formación académica de las personas de {tenant.name}</h1>
      <p className="text-sm text-slate-600">
        Cada persona carga sus títulos, certificaciones y experiencia desde Mi cuenta → Mi formación académica.
        “Verificado” significa que el administrador de la plataforma revisó el documento.
      </p>
      {error ? (
        <p className="card text-sm text-amber-900">Esta sección aún no está activa: falta ejecutar <code>supabase/academico.sql</code>.</p>
      ) : withRecords.length === 0 ? (
        <p className="card text-sm text-slate-600">Ninguna persona de tu empresa cargó su formación todavía ({members.length} personas en total).</p>
      ) : (
        withRecords.map((m) => (
          <div key={m.user_id} className="card">
            <p className="font-bold">{`${m.first_name} ${m.last_name}`.trim() || m.email} <span className="font-normal text-slate-500">· {m.email}</span></p>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              {(["degree", "certification", "experience"] as AcademicKind[]).map((k) => {
                const items = records.filter((r) => r.user_id === m.user_id && r.kind === k);
                if (items.length === 0) return null;
                return (
                  <div key={k}>
                    <p className="text-xs font-semibold uppercase text-slate-500">{KIND_TITLE[k]}</p>
                    <ul className="mt-1 space-y-1 text-sm">
                      {items.map((r) => (
                        <li key={r.id}>
                          <strong>{r.title}</strong> {r.verified && <span className="text-xs text-brand-700">✓</span>}
                          <br />
                          <span className="text-slate-600">{recordSummary(r)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
