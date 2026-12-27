import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { doneCount, getOnboarding, isComplete } from "@/lib/onboarding";
import { APPLICATION_FIELDS, KIND_LABEL, KIND_SLUG, STATUS_CLASS, STATUS_LABEL, type Application } from "@/lib/registro";
import { siteLink } from "@/lib/tenant";

export const metadata = { title: "Primeros pasos" };

export default async function OnboardingPage() {
  const { supabase, user } = await requireUser("/primeros-pasos");
  const [tracks, { data: appData }] = await Promise.all([
    getOnboarding(supabase, user.id),
    supabase.from("applications").select(APPLICATION_FIELDS).eq("user_id", user.id).neq("status", "approved").order("created_at", { ascending: false }),
  ]);
  const pending = (appData ?? []) as Application[];

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-extrabold">Primeros pasos</h1>
      <p className="mt-2 text-slate-600">Sigue estos pasos para dejar listo tu espacio. Puedes volver aquí cuando quieras desde Mi cuenta.</p>

      {pending.map((a) => (
        <div key={a.id} className="card mt-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-bold">Solicitud de {KIND_LABEL[a.kind].toLowerCase()}</p>
            <p className="mt-1 text-sm">
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[a.status]}`}>{STATUS_LABEL[a.status]}</span>
              <span className="ml-2 text-slate-500">Cuando la aprobemos, aquí aparecerán los pasos para configurar tu {a.kind === "company" ? "sitio" : "perfil"}.</span>
            </p>
          </div>
          <Link className="btn btn-secondary" href={`/registro/${KIND_SLUG[a.kind]}`}>Ver solicitud</Link>
        </div>
      ))}

      {tracks.map((t) => {
        const done = doneCount(t);
        const pct = Math.round((done / t.steps.length) * 100);
        const next = t.steps.find((s) => !s.done);
        return (
          <section key={`${t.kind}-${t.slug}`} className="card mt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t.kind === "company" ? "Tu empresa" : `Instructor en ${t.name}`}</p>
                <h2 className="text-xl font-bold">{t.kind === "company" ? t.name : "Tu perfil de instructor"}</h2>
              </div>
              <Link className="btn btn-secondary" href={siteLink(t.slug, t.kind === "company" ? "/admin" : "/instructor")}>
                Abrir mi panel
              </Link>
            </div>
            <div className="mt-4">
              <div className="flex justify-between text-sm"><span>{done} de {t.steps.length} pasos listos</span><span className="font-semibold">{pct}%</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
              </div>
            </div>
            {isComplete(t) && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">¡Todo listo! Tu {t.kind === "company" ? "sitio" : "perfil"} está configurado.</p>}
            <ol className="mt-5 space-y-3">
              {t.steps.map((s, i) => (
                <li key={s.title} className={`flex items-start gap-3 rounded-lg border p-3 ${s === next ? "border-brand-600 bg-brand-50/40" : "border-slate-200"}`}>
                  <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${s.done ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`} aria-hidden>
                    {s.done ? "✓" : i + 1}
                  </span>
                  <div className="flex-1">
                    <p className={`font-semibold ${s.done ? "text-slate-500 line-through" : ""}`}>{s.title}<span className="sr-only">{s.done ? " (listo)" : " (pendiente)"}</span></p>
                    <p className="text-sm text-slate-600">{s.text}</p>
                  </div>
                  {!s.done && <Link className={`btn shrink-0 text-sm ${s === next ? "" : "btn-secondary"}`} href={s.href}>{s.action}</Link>}
                </li>
              ))}
            </ol>
            {t.kind === "company" && (
              <p className="mt-4 text-sm text-slate-500">
                Dirección de tu sitio por ahora: <code className="rounded bg-slate-100 px-1">/e/{t.slug}</code>. Más adelante puedes usar tu propio dominio (por ejemplo cursos.tuempresa.com); pídelo al administrador de la plataforma.
              </p>
            )}
          </section>
        );
      })}

      {!tracks.length && !pending.length && (
        <div className="card mt-6">
          <p>Tu cuenta es de alumno. ¿Quieres enseñar o registrar tu empresa?</p>
          <Link className="btn mt-4" href="/registro">Ver opciones</Link>
        </div>
      )}
    </div>
  );
}
