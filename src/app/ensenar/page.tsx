import Link from "next/link";
import { getCurrentUser, getMyInstructor } from "@/lib/auth";
import { DEFAULT_TENANT_SLUG } from "@/lib/tenant";
import { saveInstructorProfile } from "./actions";

export const metadata = { title: "Enseña en la plataforma" };

const STATUS = {
  pending: { text: "Tu solicitud está en revisión. Te avisaremos aquí cuando sea aprobada.", cls: "bg-slate-100 text-slate-700" },
  approved: { text: "¡Ya eres instructor! Crea tu primer curso desde tu panel.", cls: "bg-brand-50 text-brand-700" },
  rejected: { text: "Tu solicitud no fue aprobada.", cls: "bg-amber-50 text-amber-900" },
} as const;

export default async function TeachPage({ searchParams }: PageProps<"/ensenar">) {
  const sp = await searchParams;
  const { user, tenant } = await getCurrentUser();
  const me = await getMyInstructor();

  return (
    <div>
      <section className="bg-brand-gradient py-14 text-white">
        <div className="mx-auto max-w-4xl px-4">
          <h1 className="text-4xl font-extrabold">Enseña en {tenant.name}</h1>
          <p className="mt-4 max-w-2xl text-lg text-white/85">Comparte lo que sabes, crea tu curso con videos y un examen final, y tus alumnos reciben un certificado verificable.</p>
          <ol className="mt-6 grid gap-3 text-sm sm:grid-cols-3">
            <li className="rounded-xl bg-white/10 p-3"><strong className="block">1. Envía tu perfil</strong>Lo revisamos en pocos días.</li>
            <li className="rounded-xl bg-white/10 p-3"><strong className="block">2. Crea tu curso</strong>Lecciones en video y examen final.</li>
            <li className="rounded-xl bg-white/10 p-3"><strong className="block">3. Publícalo</strong>Lo revisamos y sale al catálogo.</li>
          </ol>
        </div>
      </section>

      <div className="mx-auto max-w-2xl px-4 py-12">
        {!me && tenant.slug === DEFAULT_TENANT_SLUG ? (
          // En el catálogo central, los instructores independientes pasan por la validación completa.
          <div className="card text-center">
            <h2 className="text-xl font-bold">Regístrate como instructor independiente</h2>
            <p className="mt-2 text-slate-600">Llena tus datos, tu identificación, tu cuenta PayPal y una lección de muestra. Revisamos tu solicitud y te avisamos aquí.</p>
            <Link className="btn mt-4" href={user ? "/registro/instructor" : "/login?mode=registro&next=/registro/instructor"}>Empezar mi registro</Link>
          </div>
        ) : !user ? (
          <div className="card text-center">
            <p>Para enviar tu solicitud necesitas una cuenta.</p>
            <Link className="btn mt-4" href="/login?mode=registro&next=/ensenar">Crear cuenta</Link>
          </div>
        ) : (
          <div className="space-y-4">
            {me && (
              <div className={`rounded-xl p-4 text-sm ${STATUS[me.status].cls}`}>
                <p>{STATUS[me.status].text}</p>
                {me.status === "rejected" && me.review_note && <p className="mt-1">Motivo: {me.review_note}. Puedes corregir tu perfil y volver a enviarlo.</p>}
                {me.status === "approved" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link className="btn" href="/instructor">Ir a mi panel</Link>
                    <Link className="btn-secondary" href={`/instructores/${me.slug}`}>Ver mi perfil público</Link>
                  </div>
                )}
              </div>
            )}
            {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Perfil guardado.</p>}
            {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
            <form action={saveInstructorProfile} className="card space-y-4">
              <h2 className="text-xl font-bold">{me ? "Tu perfil de instructor" : "Quiero enseñar"}</h2>
              <div><label className="label" htmlFor="display_name">Nombre público</label><input className="input" id="display_name" name="display_name" required maxLength={80} defaultValue={me?.display_name ?? ""} /></div>
              <div><label className="label" htmlFor="headline">Título profesional</label><input className="input" id="headline" name="headline" maxLength={120} placeholder="Ingeniero en ciberseguridad, 10 años en redes" defaultValue={me?.headline ?? ""} /></div>
              <div><label className="label" htmlFor="specialty">¿Qué quieres enseñar?</label><input className="input" id="specialty" name="specialty" maxLength={120} placeholder="Hacking ético, redes, cámaras de seguridad…" defaultValue={me?.specialty ?? ""} /></div>
              <div><label className="label" htmlFor="bio">Sobre ti</label><textarea className="input" id="bio" name="bio" rows={6} required minLength={50} maxLength={4000} placeholder="Tu experiencia, certificaciones y por qué tus alumnos aprenderán contigo." defaultValue={me?.bio ?? ""} /></div>
              <div><label className="label" htmlFor="photo_url">Foto (enlace https, opcional)</label><input className="input" id="photo_url" name="photo_url" type="url" placeholder="https://…" defaultValue={me?.photo_url ?? ""} /></div>
              <div><label className="label" htmlFor="website">Sitio web o LinkedIn (opcional)</label><input className="input" id="website" name="website" type="url" placeholder="https://…" defaultValue={me?.website ?? ""} /></div>
              <button className="btn w-full">{me ? "Guardar perfil" : "Enviar solicitud"}</button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
