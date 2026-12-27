import Link from "next/link";
import type { Metadata } from "next";
import { getTenant } from "@/lib/tenant";
import { submitLead } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getTenant();
  return {
    title: "Capacitación para empresas",
    description: `Capacita a tu equipo con ${tenant.name}: tu propio espacio con tu marca, cursos del catálogo, grupos, informes y certificados verificables.`,
    alternates: { canonical: "/empresas" },
  };
}

const BENEFITS = [
  ["Tu propio espacio", "Un sitio con tu logo, tus colores y tu dominio. Tu equipo entra a un lugar que siente propio."],
  ["Cursos listos o propios", "Usa cursos del catálogo o crea los tuyos con videos, textos, archivos y clases en vivo."],
  ["Grupos e inscripciones", "Invita personas por correo o sube una lista. Al entrar a un grupo quedan inscritas en sus cursos."],
  ["Evaluación completa", "Exámenes con preguntas al azar, tareas con nota, libro de calificaciones y cursos paso a paso."],
  ["Certificados verificables", "Cada certificado tiene un código y un QR que cualquiera puede comprobar en línea."],
  ["Informes en un clic", "Avance, notas y certificados por persona y por curso, descargables en CSV."],
] as const;

const STEPS = [
  ["Conversemos", "Nos cuentas cuántas personas quieres capacitar y en qué temas."],
  ["Preparamos tu espacio", "Configuramos tu marca y los cursos. Tú invitas a tu equipo."],
  ["Mide resultados", "Sigue el avance en tiempo real y descarga los informes cuando quieras."],
] as const;

const FAQ = [
  ["¿Necesito instalar algo?", "No. Funciona en el navegador, en computadora y en celular."],
  ["¿Podemos subir nuestros propios cursos?", "Sí. Tus administradores crean cursos con un editor sencillo y deciden quién los toma."],
  ["¿Cuántas personas pueden usarlo?", "Desde equipos pequeños hasta cientos de personas. Los cupos se ajustan a tu plan."],
  ["¿Los certificados tienen validez?", "Cada certificado lleva un código único y un QR que lleva a una página de verificación pública."],
] as const;

const field = "input";

export default async function CompaniesPage({ searchParams }: PageProps<"/empresas">) {
  const sp = await searchParams;
  const tenant = await getTenant();
  const error = typeof sp.error === "string" ? sp.error : null;

  return (
    <div>
      <section className="bg-brand-gradient py-16 text-white">
        <div className="mx-auto max-w-5xl px-4">
          <p className="text-sm font-semibold uppercase tracking-wide text-white/80">Para empresas</p>
          <h1 className="mt-2 max-w-3xl text-4xl font-extrabold sm:text-5xl">Capacita a tu equipo con tu propia plataforma de cursos</h1>
          <p className="mt-4 max-w-2xl text-lg text-white/85">
            {tenant.name} te da un espacio con tu marca, cursos listos para usar, seguimiento del avance y certificados que se pueden verificar.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/registro/empresa" className="btn-light">Registrar mi empresa</Link>
            <a href="#contacto" className="rounded-lg px-4 py-2 font-semibold text-white ring-1 ring-white/60 hover:bg-white/10">Solicitar una demostración</a>
            <Link href="/cursos" className="rounded-lg px-4 py-2 font-semibold text-white ring-1 ring-white/60 hover:bg-white/10">Ver el catálogo</Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-14">
        <h2 className="text-2xl font-bold">Todo lo que tu empresa necesita para capacitar</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {BENEFITS.map(([title, text]) => (
            <div key={title} className="card">
              <h3 className="font-bold text-brand-700">{title}</h3>
              <p className="mt-2 text-sm text-slate-600">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white py-14">
        <div className="mx-auto max-w-5xl px-4">
          <h2 className="text-2xl font-bold">Cómo empezamos</h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-3">
            {STEPS.map(([title, text], i) => (
              <li key={title} className="rounded-xl border border-slate-200 p-5">
                <span className="text-brand-gradient text-3xl font-extrabold">{i + 1}</span>
                <h3 className="mt-1 font-bold">{title}</h3>
                <p className="mt-1 text-sm text-slate-600">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-10 px-4 py-14 lg:grid-cols-2">
        <div>
          <h2 className="text-2xl font-bold">Preguntas frecuentes</h2>
          <div className="mt-4 space-y-3">
            {FAQ.map(([q, a]) => (
              <details key={q} className="card">
                <summary className="cursor-pointer font-semibold">{q}</summary>
                <p className="mt-2 text-sm text-slate-600">{a}</p>
              </details>
            ))}
          </div>
        </div>

        <div id="contacto" className="scroll-mt-6">
          <h2 className="text-2xl font-bold">Hablemos</h2>
          <p className="mt-1 text-sm text-slate-600">Déjanos tus datos y te escribimos para mostrarte la plataforma.</p>
          {sp.ok ? (
            <div className="card mt-4 bg-brand-50 text-brand-700">
              <p className="font-semibold">¡Gracias! Recibimos tu solicitud.</p>
              <p className="mt-1 text-sm">Te escribiremos al correo que dejaste en los próximos días hábiles.</p>
            </div>
          ) : (
            <form action={submitLead} className="card mt-4 space-y-4">
              {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                <div><label className="label" htmlFor="name">Tu nombre</label><input className={field} id="name" name="name" required minLength={2} maxLength={100} autoComplete="name" /></div>
                <div><label className="label" htmlFor="company">Empresa</label><input className={field} id="company" name="company" required minLength={2} maxLength={120} autoComplete="organization" /></div>
                <div><label className="label" htmlFor="email">Correo</label><input className={field} id="email" name="email" type="email" required maxLength={200} autoComplete="email" /></div>
                <div><label className="label" htmlFor="phone">Teléfono o WhatsApp (opcional)</label><input className={field} id="phone" name="phone" maxLength={40} autoComplete="tel" /></div>
                <div><label className="label" htmlFor="country">País (opcional)</label><input className={field} id="country" name="country" maxLength={60} autoComplete="country-name" /></div>
                <div>
                  <label className="label" htmlFor="employees">Personas a capacitar</label>
                  <select className={field} id="employees" name="employees" defaultValue="">
                    <option value="">Elegir…</option>
                    <option value="1-20">1 a 20</option>
                    <option value="21-100">21 a 100</option>
                    <option value="101-500">101 a 500</option>
                    <option value="500+">Más de 500</option>
                  </select>
                </div>
              </div>
              <div><label className="label" htmlFor="message">¿Qué temas te interesan? (opcional)</label><textarea className={field} id="message" name="message" rows={4} maxLength={2000} /></div>
              <div className="hidden" aria-hidden="true">
                <label htmlFor="website">No completar</label>
                <input id="website" name="website" tabIndex={-1} autoComplete="off" />
              </div>
              <button className="btn w-full">Enviar solicitud</button>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
