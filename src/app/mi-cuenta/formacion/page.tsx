import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { AcademicDocUpload } from "@/components/academic-doc-upload";
import { ACADEMIC_FIELDS, KIND_TITLE, LEVELS, daysToExpire, recordSummary, type AcademicKind, type AcademicRecord } from "@/lib/academico";
import { COUNTRIES } from "@/lib/registro";
import { addAcademicRecord, deleteAcademicRecord } from "./actions";

export const metadata = { title: "Mi formación académica" };

const ADD_LABEL: Record<AcademicKind, string> = { degree: "Agregar título", certification: "Agregar certificación", experience: "Agregar experiencia" };

function CountrySelect() {
  return (
    <select className="input" name="country" defaultValue="DO">
      <option value="">País</option>
      {COUNTRIES.filter(([c]) => c !== "ZZ").map(([c, n]) => <option key={c} value={c}>{n}</option>)}
    </select>
  );
}

function AddForm({ kind, volver }: { kind: AcademicKind; volver: string }) {
  return (
    <details className="rounded-lg border border-dashed border-slate-300 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-brand-700">+ {ADD_LABEL[kind]}</summary>
      <form action={addAcademicRecord} className="mt-3 grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="volver" value={volver} />
        {kind === "degree" && (
          <>
            <select className="input" name="level" required defaultValue="">
              <option value="" disabled>Nivel</option>
              {LEVELS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
            <input className="input" name="title" required maxLength={160} placeholder="Carrera (por ejemplo, Ingeniería de Sistemas)" />
            <input className="input" name="institution" required maxLength={160} placeholder="Institución" />
            <CountrySelect />
            <input className="input" name="year" type="number" min={1950} max={2100} placeholder="Año de titulación" />
          </>
        )}
        {kind === "certification" && (
          <>
            <input className="input" name="title" required maxLength={160} placeholder="Nombre de la certificación (por ejemplo, CCNA)" />
            <input className="input" name="institution" required maxLength={160} placeholder="Entidad que la emite" />
            <input className="input" name="year" type="number" min={1950} max={2100} placeholder="Año" />
            <label className="text-sm text-slate-600">Vence (opcional)<input className="input" name="expires_on" type="date" /></label>
            <input className="input sm:col-span-2" name="verify_url" maxLength={300} placeholder="Código o enlace de verificación (opcional)" />
          </>
        )}
        {kind === "experience" && (
          <>
            <input className="input" name="title" required maxLength={160} placeholder="Cargo" />
            <input className="input" name="institution" required maxLength={160} placeholder="Empresa" />
            <label className="text-sm text-slate-600">Desde<input className="input" name="start_date" type="month" required /></label>
            <label className="text-sm text-slate-600">Hasta (vacío si sigues ahí)<input className="input" name="end_date" type="month" /></label>
            <textarea className="input sm:col-span-2" name="description" rows={2} maxLength={600} placeholder="Qué hacías, en pocas palabras" />
          </>
        )}
        <button className="btn sm:col-span-2">Guardar</button>
        <p className="text-xs text-slate-500 sm:col-span-2">Después de guardar podrás adjuntar el documento de respaldo (PDF o imagen, máximo 5 MB).</p>
      </form>
    </details>
  );
}

export default async function AcademicPage({ searchParams }: PageProps<"/mi-cuenta/formacion">) {
  const sp = await searchParams;
  const volver = typeof sp.volver === "string" && sp.volver.startsWith("/registro/") ? sp.volver : "";
  const { supabase, user } = await requireUser("/mi-cuenta/formacion");
  const { data, error } = await supabase.from("academic_records").select(ACADEMIC_FIELDS).eq("user_id", user.id).order("created_at");
  const records = (data ?? []) as AcademicRecord[];

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href={volver || "/mi-cuenta"} className="text-sm text-brand-700 hover:underline">← {volver ? "Volver a mi solicitud" : "Mi cuenta"}</Link>
      <h1 className="mt-2 text-3xl font-bold">Mi formación académica</h1>
      <p className="mt-2 text-slate-600">
        Agrega tus títulos, certificaciones y experiencia. Los documentos son privados: solo los ve el administrador de la plataforma.
        Lo que él verifica aparece con una insignia en tu perfil público de instructor.
      </p>
      {sp.ok === "agregado" && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Guardado. Adjunta el documento de respaldo para que pueda verificarse.</p>}
      {typeof sp.error === "string" && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
      {error && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Esta sección aún no está activa en la plataforma.</p>}

      {(["degree", "certification", "experience"] as AcademicKind[]).map((kind) => {
        const mine = records.filter((r) => r.kind === kind);
        return (
          <section key={kind} className="card mt-6 space-y-3">
            <h2 className="text-xl font-bold">{KIND_TITLE[kind]}</h2>
            {mine.length === 0 && <p className="text-sm text-slate-500">Todavía no agregaste ninguno.</p>}
            {mine.map((r) => {
              const days = daysToExpire(r.expires_on);
              return (
                <div key={r.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">
                        {r.title}{" "}
                        {r.verified ? (
                          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">✓ Verificado</span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Sin verificar</span>
                        )}
                      </p>
                      <p className="text-sm text-slate-600">{recordSummary(r)}</p>
                      {r.description && <p className="mt-1 text-sm text-slate-600">{r.description}</p>}
                      {days !== null && days < 0 && <p className="mt-1 text-sm font-semibold text-red-700">Venció: renuévala y sube el nuevo documento.</p>}
                      {days !== null && days >= 0 && days <= 30 && <p className="mt-1 text-sm font-semibold text-amber-700">Vence en {days} días.</p>}
                    </div>
                    <form action={deleteAcademicRecord}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="volver" value={volver} />
                      <button className="text-sm text-red-600 hover:underline">Quitar</button>
                    </form>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
                    {r.document_name ? <span>📎 {r.document_name}</span> : <span className="text-amber-700">Sin documento</span>}
                    <AcademicDocUpload userId={user.id} recordId={r.id} hasDocument={Boolean(r.document_path)} />
                  </div>
                </div>
              );
            })}
            <AddForm kind={kind} volver={volver} />
          </section>
        );
      })}
    </div>
  );
}
