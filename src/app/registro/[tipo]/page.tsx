import { siteLink } from "@/lib/tenant";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { ApplicationFileUpload } from "@/components/application-file-upload";
import {
  APPLICATION_FIELDS, COUNTRIES, EVENT_LABEL, FILES_BY_KIND, FILE_HINT, FILE_LABEL, ID_TYPES, STATUS_CLASS, STATUS_LABEL,
  isEditable, isFreeEmail, type Application, type ApplicationEvent, type ApplicationFile,
} from "@/lib/registro";
import { isEmailConfigured } from "@/lib/email";
import { isAdminClientConfigured } from "@/lib/supabase/admin";
import { daysUntil, getApplicationExtra, getSettingBool } from "@/lib/validaciones";
import {
  confirmRevalidation, deleteDraft, removeApplicationFile, saveApplication, sendContactCode, submitApplication, verifyContactCode,
} from "../actions";

export const metadata = { title: "Mi solicitud" };

const STATUS_TEXT: Record<Application["status"], string> = {
  draft: "Completa tus datos y documentos, y envía la solicitud cuando esté lista. Puedes guardar y seguir después.",
  submitted: "Recibimos tu solicitud. La revisaremos pronto y verás aquí la respuesta.",
  in_review: "Estamos revisando tu solicitud.",
  approved: "¡Tu solicitud fue aprobada!",
  rejected: "Tu solicitud no fue aprobada.",
  needs_changes: "Necesitamos que corrijas algo antes de aprobar tu solicitud.",
  suspended: "Tu cuenta está suspendida.",
};

export default async function ApplicationPage({ params, searchParams }: PageProps<"/registro/[tipo]">) {
  const { tipo } = await params;
  const sp = await searchParams;
  const kind = tipo === "empresa" ? "company" : tipo === "instructor" ? "instructor" : null;
  if (!kind) notFound();
  const { supabase, user } = await requireUser(`/registro/${tipo}`);

  const { data: list } = await supabase
    .from("applications")
    .select(APPLICATION_FIELDS)
    .eq("user_id", user.id)
    .eq("kind", kind)
    .order("created_at", { ascending: false })
    .limit(5);
  const all = (list ?? []) as Application[];
  const open = all.find((a) => a.status !== "rejected") ?? null;
  const lastRejected = !open ? all.find((a) => a.status === "rejected") ?? null : null;
  const app = open;
  const shown = app ?? lastRejected;

  const [{ data: filesData }, { data: eventsData }, { data: tenantData }, { count: academicCount }] = await Promise.all([
    app ? supabase.from("application_files").select("id, kind, path, name, created_at").eq("application_id", app.id).order("created_at") : Promise.resolve({ data: [] }),
    shown ? supabase.from("application_events").select("id, action, note, created_at, actor").eq("application_id", shown.id).order("created_at") : Promise.resolve({ data: [] }),
    app?.status === "approved" && app.kind === "company" && app.tenant_id
      ? supabase.from("tenants").select("slug").eq("id", app.tenant_id).maybeSingle<{ slug: string }>()
      : Promise.resolve({ data: null }),
    kind === "instructor"
      ? supabase.from("academic_records").select("id", { count: "exact", head: true }).eq("user_id", user.id)
      : Promise.resolve({ count: null }),
  ]);
  const [extra, emailRequired] = await Promise.all([
    app ? getApplicationExtra(supabase, app.id) : Promise.resolve(null),
    getSettingBool(supabase, "verify_contact_email"),
  ]);
  const canSendCodes = isEmailConfigured() && isAdminClientConfigured();
  const revalidateIn = app?.status === "approved" ? daysUntil(extra?.revalidate_by ?? null) : null;
  const files = (filesData ?? []) as ApplicationFile[];
  const events = (eventsData ?? []) as ApplicationEvent[];
  const editable = !app || isEditable(app.status);
  const underReview = app?.status === "submitted" || app?.status === "in_review";
  const needsEmailCheck = Boolean(app && extra && !extra.email_verified_at && canSendCodes);
  // Antes de guardar la solicitud, usa el nombre de empresa que escribió al crear la cuenta.
  const signupCompany = typeof user.user_metadata?.company_name === "string" ? user.user_metadata.company_name : "";
  const v = (k: keyof Application) =>
    app ? String(app[k] ?? "") : kind === "company" && (k === "trade_name" || k === "legal_name") ? signupCompany : "";
  const faltan = typeof sp.faltan === "string" ? sp.faltan.split("\n").filter(Boolean) : [];
  const needsLetter = kind === "company" && app && isFreeEmail(app.contact_email);
  const fileKinds = FILES_BY_KIND[kind].filter((k) => k !== "authorization_letter" || needsLetter || files.some((f) => f.kind === k));

  // Verificación del correo de contacto: dentro del formulario mientras se edita, y visible tras enviar.
  const verifyBlock = (
    app && (editable || (underReview && !extra?.email_verified_at)) && extra && (emailRequired || canSendCodes) && (
        <section id="verificar" className="card mt-6 space-y-3">
          <h2 className="text-xl font-bold">Verificar correo de contacto {extra.email_verified_at && <span className="text-brand-700">✓</span>}</h2>
          {extra.email_verified_at ? (
            <p className="text-sm text-slate-600">
              Verificaste <strong>{app.contact_email}</strong>. Si cambias el correo tendrás que verificarlo otra vez.
            </p>
          ) : !canSendCodes ? (
            <p className="text-sm text-amber-800">El envío de códigos aún no está disponible. Lo verificaremos al revisar tu solicitud.</p>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                Te enviaremos un código de 6 dígitos a <strong>{app.contact_email || "tu correo de contacto"}</strong>.
                {emailRequired ? " Es obligatorio para enviar la solicitud." : " Es opcional, pero agiliza la revisión."}
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <form action={sendContactCode}>
                  <input type="hidden" name="tipo" value={tipo} />
                  <input type="hidden" name="id" value={app.id} />
                  <button className="btn-secondary">Enviarme un código</button>
                </form>
                <form action={verifyContactCode} className="flex items-end gap-2">
                  <input type="hidden" name="tipo" value={tipo} />
                  <input type="hidden" name="id" value={app.id} />
                  <div>
                    <label className="label" htmlFor="code">Código</label>
                    <input className="input w-36 tracking-widest" id="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="123456" required />
                  </div>
                  <button className="btn">Verificar</button>
                </form>
              </div>
            </>
          )}
        </section>
      )
  );

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/registro" className="text-sm text-brand-700 hover:underline">← Registro</Link>
      <h1 className="mt-2 text-3xl font-bold">{kind === "company" ? "Registrar mi empresa" : "Ser instructor independiente"}</h1>

      {shown && (
        <div className={`mt-6 rounded-xl p-4 text-sm ${STATUS_CLASS[shown.status]}`}>
          <p className="font-semibold">Estado: {STATUS_LABEL[shown.status]}</p>
          <p className="mt-1">{STATUS_TEXT[shown.status]}</p>
          {shown.decision_note && <p className="mt-2 whitespace-pre-line">Mensaje del administrador: {shown.decision_note}</p>}
          {lastRejected && <p className="mt-2">Puedes enviar una solicitud nueva con los datos corregidos.</p>}
          {revalidateIn !== null && revalidateIn <= 30 && app && (
            <div className="mt-3 rounded-lg bg-white/70 p-3">
              <p className="font-semibold">
                {revalidateIn >= 0 ? `Tu revalidación anual vence en ${revalidateIn} día(s).` : `Tu revalidación anual venció hace ${-revalidateIn} día(s).`}
              </p>
              <p className="mt-1">
                Confirma que tus datos y documentos siguen vigentes. Si cambió algo, escríbenos antes de confirmar.
                {revalidateIn < 0 && " Si pasan 30 días desde el vencimiento sin confirmar, la cuenta se suspende."}
              </p>
              <form action={confirmRevalidation} className="mt-2">
                <input type="hidden" name="tipo" value={tipo} />
                <input type="hidden" name="id" value={app.id} />
                <button className="btn">Mis datos siguen vigentes</button>
              </form>
            </div>
          )}
          {app?.status === "approved" && (
            <div className="mt-3 flex flex-wrap gap-2">
              {app.kind === "company" ? (
                <>
                  <Link className="btn" href="/primeros-pasos">Configurar mi sitio paso a paso</Link>
                  {tenantData && <Link className="btn btn-secondary" href={siteLink(tenantData.slug)}>Ver mi sitio</Link>}
                </>
              ) : (
                <>
                  <Link className="btn" href="/primeros-pasos">Configurar mi perfil paso a paso</Link>
                  <Link className="btn btn-secondary" href="/instructor">Ir a mi panel de instructor</Link>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {sp.ok === "guardado" && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Datos guardados. Ahora adjunta tus documentos.</p>}
      {sp.ok === "codigo" && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Te enviamos un código. Revisa tu correo (y la carpeta de spam).</p>}
      {sp.ok === "verificado" && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">¡Correo verificado!</p>}
      {sp.ok === "revalidado" && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Gracias. Tus datos quedan vigentes por un año más.</p>}
      {underReview && app && (
        <section className="card mt-6 border-brand-600/40">
          <h2 className="text-xl font-bold">{sp.ok === "enviada" ? "¡Solicitud enviada! ✓" : "Tu solicitud está en revisión"}</h2>
          {sp.codigo === "1" && (
            <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">
              Te enviamos un código a <strong>{app.contact_email}</strong>. Revisa tu correo (y la carpeta de spam) y escríbelo abajo. Vence en 15 minutos.
            </p>
          )}
          <p className="mt-3 font-semibold">¿Qué sigue?</p>
          <ol className="mt-2 list-inside list-decimal space-y-1 text-sm text-slate-700">
            {needsEmailCheck && <li><a className="font-semibold text-brand-700 hover:underline" href="#verificar">Confirma tu correo</a> con el código que te enviamos (vence en 15 minutos).</li>}
            <li>Revisamos tus datos y documentos, normalmente en 1 a 3 días hábiles.</li>
            <li>Si falta algo te lo pediremos aquí; puede que te llamemos o escribamos por WhatsApp al {app.phone || "teléfono que indicaste"}.</li>
            <li>Cuando aprobemos tu solicitud, en esta misma página verás cómo {kind === "company" ? "configurar tu sitio" : "crear tu primer curso"}.</li>
          </ol>
          <p className="mt-3 text-xs text-slate-500">Puedes cerrar esta página: tu solicitud quedó guardada. Abajo puedes ver los datos que enviaste.</p>
        </section>
      )}
      {typeof sp.error === "string" && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <Collapsible collapsed={!editable}>
      {/* 1. Datos */}
      <form id="datos" action={saveApplication} className="card mt-6 space-y-4">
        <input type="hidden" name="tipo" value={tipo} />
        <input type="hidden" name="id" value={app?.id ?? ""} />
        <h2 className="text-xl font-bold">1. Datos {kind === "company" ? "de la empresa" : "personales"}</h2>
        <fieldset disabled={!editable} className="space-y-4">
          {kind === "company" ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="label" htmlFor="legal_name">Razón social</label><input className="input" id="legal_name" name="legal_name" maxLength={160} placeholder="Demo S.R.L." defaultValue={v("legal_name")} /></div>
                <div><label className="label" htmlFor="trade_name">Nombre comercial</label><input className="input" id="trade_name" name="trade_name" maxLength={80} placeholder="Demo" defaultValue={v("trade_name")} /></div>
              </div>
              <div>
                <label className="label" htmlFor="desired_slug">Dirección corta deseada</label>
                <input className="input" id="desired_slug" name="desired_slug" maxLength={40} pattern="[a-z0-9-]{3,40}" placeholder="demo" defaultValue={v("desired_slug")} />
                <p className="mt-1 text-xs text-slate-500">Solo minúsculas, números y guiones. Será la dirección de tu sitio, por ejemplo demo.tu-dominio.com.</p>
              </div>
            </>
          ) : (
            <>
              <div><label className="label" htmlFor="display_name">Nombre completo (como en tu cédula)</label><input className="input" id="display_name" name="display_name" maxLength={80} defaultValue={v("display_name")} /></div>
              <div><label className="label" htmlFor="specialty">Especialidad</label><input className="input" id="specialty" name="specialty" maxLength={120} placeholder="Redes, hacking ético, cámaras de seguridad…" defaultValue={v("specialty")} /></div>
              <div><label className="label" htmlFor="bio">Sobre ti</label><textarea className="input" id="bio" name="bio" rows={5} maxLength={4000} placeholder="Tu experiencia y lo que enseñarás (al menos 50 caracteres)." defaultValue={v("bio")} /></div>
            </>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="country">País</label>
              <select className="input" id="country" name="country" defaultValue={v("country") || "DO"}>
                {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="id_type">Tipo de identificación</label>
              <select className="input" id="id_type" name="id_type" defaultValue={v("id_type") || (kind === "company" ? "RNC" : "CI")}>
                {ID_TYPES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="id_number">Número</label>
              <input className="input" id="id_number" name="id_number" maxLength={40} placeholder={kind === "company" ? "101234567" : "00112345678"} defaultValue={v("id_number")} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-slate-500">El número debe ser único en la plataforma. Lo comparamos con el documento que adjuntes.</p>

          {kind === "company" && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="label" htmlFor="registration_number">Registro mercantil o matrícula de comercio (opcional)</label><input className="input" id="registration_number" name="registration_number" maxLength={40} defaultValue={v("registration_number")} /></div>
                <div><label className="label" htmlFor="billing_address">Dirección fiscal (facturación)</label><input className="input" id="billing_address" name="billing_address" maxLength={240} defaultValue={v("billing_address")} /></div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="label" htmlFor="legal_rep_name">Representante legal</label><input className="input" id="legal_rep_name" name="legal_rep_name" maxLength={120} defaultValue={v("legal_rep_name")} /></div>
                <div><label className="label" htmlFor="legal_rep_id">Cédula del representante legal</label><input className="input" id="legal_rep_id" name="legal_rep_id" maxLength={30} defaultValue={v("legal_rep_id")} /></div>
              </div>
            </>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="contact_email">Correo de contacto</label>
              <input className="input" id="contact_email" name="contact_email" type="email" maxLength={160} defaultValue={v("contact_email") || user.email || ""} />
              {kind === "company" && <p className="mt-1 text-xs text-slate-500">Mejor con el dominio de tu empresa. Con Gmail u Hotmail te pediremos una carta de autorización.</p>}
            </div>
            <div><label className="label" htmlFor="phone">Teléfono o WhatsApp</label><input className="input" id="phone" name="phone" type="tel" maxLength={30} placeholder="+591 70000000" defaultValue={v("phone")} /></div>
          </div>
          {kind === "instructor" && (
            <div>
              <label className="label" htmlFor="paypal_email">Correo de tu cuenta PayPal</label>
              <input className="input" id="paypal_email" name="paypal_email" type="email" maxLength={160} defaultValue={v("paypal_email")} />
              <p className="mt-1 text-xs text-slate-500">Ahí recibirás tus ventas. El nombre de la cuenta debe coincidir con el de tu cédula.</p>
            </div>
          )}

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="terms_accepted" defaultChecked={app?.terms_accepted} className="mt-1" />
            <span>Declaro que los datos son verdaderos y acepto los términos y condiciones de la plataforma.</span>
          </label>
          {kind === "instructor" && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="copyright_accepted" defaultChecked={app?.copyright_accepted} className="mt-1" />
              <span>Declaro que el contenido de mis cursos es propio o tengo permiso para usarlo, y respondo por los derechos de autor.</span>
            </label>
          )}
        </fieldset>
        {editable && <button className="btn w-full">{app ? "Guardar cambios" : "Guardar y continuar"}</button>}
      </form>

      {editable && verifyBlock}

      {/* 2. Documentos */}
      <section id="documentos" className="card mt-6 space-y-4">
        <h2 className="text-xl font-bold">2. Documentos</h2>
        {!app ? (
          <p className="text-sm text-slate-600">Guarda primero tus datos para poder adjuntar documentos.</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">Quedan privados: solo los ves tú y el administrador de la plataforma.</p>
            {fileKinds.map((k) => {
              const mine = files.filter((f) => f.kind === k);
              return (
                <div key={k} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">{FILE_LABEL[k]} {mine.length > 0 && <span className="text-brand-700">✓</span>}</p>
                      <p className="text-xs text-slate-500">{FILE_HINT[k]}</p>
                    </div>
                    {editable && <ApplicationFileUpload applicationId={app.id} kind={k} />}
                  </div>
                  {mine.length > 0 && (
                    <ul className="mt-2 space-y-1 text-sm">
                      {mine.map((f) => (
                        <li key={f.id} className="flex items-center gap-3">
                          <span>📎 {f.name || "archivo"}</span>
                          {editable && (
                            <form action={removeApplicationFile}>
                              <input type="hidden" name="tipo" value={tipo} />
                              <input type="hidden" name="file_id" value={f.id} />
                              <button className="text-red-600 hover:underline">Quitar</button>
                            </form>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </>
        )}
      </section>

      {kind === "instructor" && (
        <section id="formacion" className="card mt-6 space-y-2">
          <h2 className="text-xl font-bold">Formación académica</h2>
          <p className="text-sm text-slate-600">
            Agrega al menos un título, certificación o experiencia, con su documento. Lo verificado se muestra con una insignia en tu perfil público.
          </p>
          <p className="text-sm">
            Registros cargados: <strong>{academicCount ?? 0}</strong>{" "}
            {(academicCount ?? 0) === 0 && <span className="text-amber-700">(obligatorio para enviar)</span>}
          </p>
          <Link className="btn-secondary inline-block" href={`/mi-cuenta/formacion?volver=/registro/${tipo}`}>
            {(academicCount ?? 0) === 0 ? "Agregar mi formación" : "Ver o editar mi formación"}
          </Link>
        </section>
      )}

      </Collapsible>

      {!editable && verifyBlock}

      {/* 3. Enviar */}
      {app && editable && (
        <section id="enviar" className="card mt-6 space-y-3">
          <h2 className="text-xl font-bold">3. Enviar</h2>
          {faltan.length > 0 && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <p className="font-semibold">Antes de enviar falta:</p>
              <ul className="mt-1 list-inside list-disc">{faltan.map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
          <p className="text-sm text-slate-600">Guarda tus cambios antes de enviar. Revisamos que todo esté completo y que la identificación no esté registrada por otra {kind === "company" ? "empresa" : "persona"}.</p>
          <form action={submitApplication}>
            <input type="hidden" name="tipo" value={tipo} />
            <input type="hidden" name="id" value={app.id} />
            <button className="btn w-full">Enviar solicitud</button>
          </form>
          {app.status === "draft" && (
            <form action={deleteDraft} className="text-center">
              <input type="hidden" name="tipo" value={tipo} />
              <input type="hidden" name="id" value={app.id} />
              <button className="text-sm text-red-600 hover:underline">Borrar este borrador</button>
            </form>
          )}
        </section>
      )}

      {events.length > 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-bold">Historial</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-600">
            {events.map((e) => (
              <li key={e.id}>
                <LocalTime value={e.created_at} short /> · {EVENT_LABEL[e.action] ?? e.action}
                {e.note && <> · “{e.note}”</>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Después de enviar, los datos quedan plegados para que la página muestre primero el estado. */
function Collapsible({ collapsed, children }: { collapsed: boolean; children: React.ReactNode }) {
  if (!collapsed) return <>{children}</>;
  return (
    <details className="mt-6 rounded-xl border border-slate-200 bg-white px-4 py-3">
      <summary className="cursor-pointer font-semibold text-slate-700">Ver los datos y documentos que enviaste</summary>
      <div className="pb-2">{children}</div>
    </details>
  );
}
