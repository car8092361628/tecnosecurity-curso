import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import {
  APPLICATION_FIELDS, BUCKET, EVENT_LABEL, FILE_LABEL, KIND_LABEL, STATUS_CLASS, STATUS_LABEL, countryName, isFreeEmail,
  type Application, type ApplicationEvent, type ApplicationFile,
} from "@/lib/registro";
import { ACADEMIC_BUCKET, ACADEMIC_FIELDS, KIND_TITLE, daysToExpire, recordSummary, type AcademicRecord } from "@/lib/academico";
import { daysUntil, getApplicationExtra } from "@/lib/validaciones";
import { reviewApplication, saveChecks, setAcademicVerified } from "../actions";

export const metadata = { title: "Revisar solicitud" };

const OK_TEXT: Record<string, string> = {
  lista: "Lista de control guardada.",
  start_review: "La solicitud quedó en revisión.",
  approve: "Solicitud aprobada.",
  reject: "Solicitud rechazada.",
  request_changes: "Se pidió una corrección al solicitante.",
  suspend: "Cuenta suspendida.",
  reactivate: "Cuenta reactivada.",
};

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase text-slate-500">{label}</dt>
      <dd className="break-words">{value || <span className="text-slate-400">—</span>}</dd>
    </div>
  );
}

function Decision({ id, action, label, cls, noteRequired, placeholder }: { id: string; action: string; label: string; cls: string; noteRequired?: boolean; placeholder?: string }) {
  return (
    <form action={reviewApplication} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      {placeholder !== undefined && (
        <textarea className="input" name="note" rows={2} maxLength={1000} required={noteRequired} minLength={noteRequired ? 5 : undefined} placeholder={placeholder} />
      )}
      <button className={cls}>{label}</button>
    </form>
  );
}

export default async function ReviewApplicationPage({ params, searchParams }: PageProps<"/admin/general/registros/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase } = await requireSuperAdmin();
  const { data: appData } = await supabase.from("applications").select(APPLICATION_FIELDS).eq("id", id).maybeSingle<Application>();
  if (!appData) notFound();
  const a = appData;
  const extra = await getApplicationExtra(supabase, id);
  const revalidateIn = daysUntil(extra?.revalidate_by ?? null);

  const [{ data: filesData }, { data: eventsData }, { data: problems }, { data: applicant }, { data: tenant }] = await Promise.all([
    supabase.from("application_files").select("id, kind, path, name, created_at").eq("application_id", id).order("created_at"),
    supabase.from("application_events").select("id, action, note, created_at, actor").eq("application_id", id).order("created_at"),
    supabase.rpc("application_problems", { p_application: id }),
    supabase.from("profiles").select("first_name, last_name").eq("id", a.user_id).maybeSingle<{ first_name: string; last_name: string }>(),
    a.tenant_id ? supabase.from("tenants").select("name, slug").eq("id", a.tenant_id).maybeSingle<{ name: string; slug: string }>() : Promise.resolve({ data: null }),
  ]);
  const files = (filesData ?? []) as ApplicationFile[];
  const events = (eventsData ?? []) as ApplicationEvent[];
  const missing = (problems ?? []) as string[];
  const { data: signed } = files.length ? await supabase.storage.from(BUCKET).createSignedUrls(files.map((f) => f.path), 60 * 30) : { data: [] };
  const urlFor = (path: string) => signed?.find((s) => s.path === path)?.signedUrl ?? null;

  // Formación académica del solicitante (academico.sql). Si aún no existe la tabla, no se muestra.
  const { data: academicData, error: academicError } = await supabase
    .from("academic_records")
    .select(ACADEMIC_FIELDS)
    .eq("user_id", a.user_id)
    .order("kind")
    .order("created_at");
  const academic = (academicData ?? []) as AcademicRecord[];
  const docPaths = academic.map((r) => r.document_path).filter(Boolean) as string[];
  const { data: academicSigned } = docPaths.length ? await supabase.storage.from(ACADEMIC_BUCKET).createSignedUrls(docPaths, 60 * 30) : { data: [] };
  const academicUrl = (path: string | null) => (path ? academicSigned?.find((s) => s.path === path)?.signedUrl ?? null : null);

  const actorIds = [...new Set(events.map((e) => e.actor).filter(Boolean))] as string[];
  const { data: actors } = actorIds.length ? await supabase.from("profiles").select("id, first_name, last_name").in("id", actorIds) : { data: [] };
  const actorName = (uid: string | null) => {
    if (!uid) return "Sistema";
    if (uid === a.user_id) return "Solicitante";
    const p = (actors ?? []).find((x: { id: string }) => x.id === uid) as { first_name: string; last_name: string } | undefined;
    return p ? `${p.first_name} ${p.last_name}`.trim() || "Administrador" : "Administrador";
  };

  const reviewing = a.status === "submitted" || a.status === "in_review";
  const title = a.kind === "company" ? a.trade_name || a.legal_name : a.display_name;

  return (
    <div className="space-y-6">
      <Link href="/admin/general/registros" className="text-sm text-brand-700 hover:underline">← Todos los registros</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-bold">{title || "(sin nombre)"}</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[a.status]}`}>{STATUS_LABEL[a.status]}</span>
        <span className="text-sm text-slate-500">{KIND_LABEL[a.kind]}</span>
      </div>
      {typeof sp.ok === "string" && OK_TEXT[sp.ok] && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{OK_TEXT[sp.ok]}</p>}
      {typeof sp.error === "string" && <p className="whitespace-pre-line rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section className="card">
            <h3 className="mb-3 font-bold">Datos</h3>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <Field label="Identificación" value={`${a.id_type} ${a.id_number} · ${countryName(a.country)}`} />
              <Field label="Cuenta" value={applicant ? `${applicant.first_name} ${applicant.last_name}`.trim() : ""} />
              {a.kind === "company" ? (
                <>
                  <Field label="Razón social" value={a.legal_name} />
                  <Field label="Nombre comercial" value={a.trade_name} />
                  <Field label="Dirección corta" value={a.desired_slug} />
                  <Field label="Matrícula de comercio" value={a.registration_number} />
                  <Field label="Representante legal" value={`${a.legal_rep_name}${a.legal_rep_id ? ` · CI ${a.legal_rep_id}` : ""}`} />
                  <Field label="Dirección fiscal" value={a.billing_address} />
                </>
              ) : (
                <>
                  <Field label="Nombre completo" value={a.display_name} />
                  <Field label="Especialidad" value={a.specialty} />
                  <Field label="Correo PayPal" value={a.paypal_email} />
                  <div className="sm:col-span-2"><Field label="Sobre la persona" value={<span className="whitespace-pre-line">{a.bio}</span>} /></div>
                </>
              )}
              <Field label="Correo de contacto" value={<>{a.contact_email}{a.kind === "company" && isFreeEmail(a.contact_email) && <span className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-900">gratuito</span>}</>} />
              <Field label="Teléfono" value={<>{a.phone} <span className="text-xs text-slate-500">(confírmalo por llamada o WhatsApp)</span></>} />
              {extra && (
                <Field
                  label="Correo verificado"
                  value={extra.email_verified_at ? <span className="text-brand-700">Sí, con código</span> : <span className="text-amber-700">No</span>}
                />
              )}
              {extra?.revalidate_by && a.status === "approved" && (
                <Field
                  label="Revalidación anual"
                  value={<>{extra.revalidate_by}{revalidateIn !== null && revalidateIn < 0 && <span className="ml-1 text-red-700">(vencida)</span>}</>}
                />
              )}
              <Field label="Términos" value={a.terms_accepted ? "Aceptados" : "No"} />
              {a.kind === "instructor" && <Field label="Derechos de autor" value={a.copyright_accepted ? "Declaración aceptada" : "No"} />}
              {tenant && <Field label={a.kind === "company" ? "Empresa creada" : "Enseña en"} value={`${tenant.name} (${tenant.slug})`} />}
            </dl>
            {a.kind === "instructor" && a.paypal_email && (
              <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                Antes de pagarle, confirma en PayPal que el nombre de la cuenta {a.paypal_email} coincide con el de la cédula.
              </p>
            )}
          </section>

          <section className="card">
            <h3 className="mb-3 font-bold">Documentos</h3>
            {files.length === 0 ? (
              <p className="text-sm text-slate-500">No adjuntó documentos.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {files.map((f) => {
                  const url = urlFor(f.path);
                  return (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2">
                      <span><strong>{FILE_LABEL[f.kind]}</strong> · {f.name}</span>
                      {url ? <a className="text-brand-700 underline" href={url} target="_blank" rel="noopener noreferrer">Abrir</a> : <span className="text-slate-400">No disponible</span>}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">Los enlaces vencen en 30 minutos. Para confirmar un NIT de Bolivia puedes usar el padrón del SIN, y para una empresa, Fundempresa.</p>
          </section>

          {!academicError && (
            <section id="formacion" className="card">
              <h3 className="mb-3 font-bold">Formación académica ({academic.length})</h3>
              {academic.length === 0 ? (
                <p className="text-sm text-slate-500">No cargó formación académica{a.kind === "instructor" ? " (es obligatoria para instructores)" : ""}.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {academic.map((r) => {
                    const url = academicUrl(r.document_path);
                    const days = daysToExpire(r.expires_on);
                    return (
                      <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 p-2">
                        <div>
                          <p><span className="text-xs uppercase text-slate-500">{KIND_TITLE[r.kind]}</span> · <strong>{r.title}</strong></p>
                          <p className="text-slate-600">{recordSummary(r)}</p>
                          {r.verify_url && <p className="text-slate-600">Verificación: {/^https?:\/\//.test(r.verify_url) ? <a className="text-brand-700 underline" href={r.verify_url} target="_blank" rel="noopener noreferrer nofollow">{r.verify_url}</a> : r.verify_url}</p>}
                          {days !== null && days < 0 && <p className="font-semibold text-red-700">Vencida</p>}
                          {url ? <a className="text-brand-700 underline" href={url} target="_blank" rel="noopener noreferrer">Ver documento</a> : <span className="text-amber-700">Sin documento</span>}
                        </div>
                        <form action={setAcademicVerified}>
                          <input type="hidden" name="record_id" value={r.id} />
                          <input type="hidden" name="back" value={`/admin/general/registros/${a.id}`} />
                          <input type="hidden" name="verified" value={r.verified ? "0" : "1"} />
                          {r.verified ? (
                            <button className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-100">✓ Verificado · quitar</button>
                          ) : (
                            <button className="btn-secondary py-1 text-xs">Marcar verificado</button>
                          )}
                        </form>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {events.length > 0 && (
            <section className="card">
              <h3 className="mb-3 font-bold">Historial</h3>
              <ul className="space-y-1 text-sm text-slate-600">
                {events.map((e) => (
                  <li key={e.id}><LocalTime value={e.created_at} short /> · {EVENT_LABEL[e.action] ?? e.action} · {actorName(e.actor)}{e.note && <> · “{e.note}”</>}</li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <div className="space-y-6">
          {missing.length > 0 && a.status !== "approved" && a.status !== "suspended" && (
            <section className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
              <p className="font-semibold">Le falta:</p>
              <ul className="mt-1 list-inside list-disc">{missing.map((m) => <li key={m}>{m}</li>)}</ul>
            </section>
          )}

          <section className="card">
            <h3 className="mb-3 font-bold">Lista de control</h3>
            <form action={saveChecks} className="space-y-2 text-sm">
              <input type="hidden" name="id" value={a.id} />
              <label className="flex items-start gap-2"><input type="checkbox" name="check_identity" defaultChecked={a.check_identity} className="mt-1" /><span>La identificación existe y coincide con el documento y la selfie, y el teléfono se confirmó por llamada o WhatsApp</span></label>
              <label className="flex items-start gap-2"><input type="checkbox" name="check_documents" defaultChecked={a.check_documents} className="mt-1" /><span>Los documentos se leen bien y son válidos</span></label>
              <label className="flex items-start gap-2"><input type="checkbox" name="check_academic" defaultChecked={a.check_academic} className="mt-1" /><span>{a.kind === "instructor" ? "La formación y la lección de muestra son adecuadas" : "Datos de facturación revisados"}</span></label>
              <button className="btn-secondary w-full">Guardar lista</button>
            </form>
          </section>

          <section className="card space-y-4">
            <h3 className="font-bold">Decisión</h3>
            {a.status === "submitted" && <Decision id={a.id} action="start_review" label="Empezar a revisar" cls="btn-secondary w-full" />}
            {reviewing && (
              <>
                <Decision id={a.id} action="approve" label={a.kind === "company" ? "Aprobar y crear su espacio" : "Aprobar como instructor"} cls="btn w-full" placeholder="Mensaje de bienvenida (opcional)" />
                <Decision id={a.id} action="request_changes" label="Pedir corrección" cls="btn-secondary w-full" noteRequired placeholder="Qué debe corregir (lo verá el solicitante)" />
                <Decision id={a.id} action="reject" label="Rechazar" cls="w-full rounded-lg bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700" noteRequired placeholder="Motivo del rechazo (lo verá el solicitante)" />
              </>
            )}
            {a.status === "needs_changes" && (
              <>
                <p className="text-sm text-slate-600">Esperando que el solicitante corrija y vuelva a enviar.</p>
                <Decision id={a.id} action="reject" label="Rechazar" cls="w-full rounded-lg bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700" noteRequired placeholder="Motivo del rechazo" />
              </>
            )}
            {a.status === "approved" && (
              <Decision id={a.id} action="suspend" label={a.kind === "company" ? "Suspender empresa" : "Suspender instructor"} cls="w-full rounded-lg bg-slate-800 px-4 py-2 font-semibold text-white hover:bg-slate-900" noteRequired placeholder="Motivo de la suspensión" />
            )}
            {a.status === "suspended" && <Decision id={a.id} action="reactivate" label="Reactivar" cls="btn w-full" />}
            {a.status === "rejected" && <p className="text-sm text-slate-600">Rechazada. La persona puede enviar una solicitud nueva.</p>}
            <p className="text-xs text-slate-500">Para aprobar, marca antes la identificación y los documentos en la lista de control.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
