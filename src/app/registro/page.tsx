import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { APPLICATION_FIELDS, KIND_SLUG, STATUS_CLASS, STATUS_LABEL, type Application } from "@/lib/registro";

export const metadata = { title: "Registrarse en la plataforma" };

export default async function RegisterPage() {
  const { supabase, user, tenant } = await getCurrentUser();
  const { data } = user
    ? await supabase.from("applications").select(APPLICATION_FIELDS).eq("user_id", user.id).order("created_at", { ascending: false })
    : { data: [] };
  const mine = (data ?? []) as Application[];

  const options = [
    {
      kind: "company" as const,
      title: "Registrar mi empresa",
      text: "Tu propio espacio con tu marca, tus cursos privados y tus personas. Ideal para capacitar a tu equipo o a tus clientes.",
      needs: ["RNC o registro de la empresa", "Registro mercantil (opcional)", "Cédula del representante legal"],
    },
    {
      kind: "instructor" as const,
      title: "Ser instructor independiente",
      text: `Vende tus cursos en el catálogo de ${tenant.name}. Te quedas con el 70% de cada venta y cobras por PayPal.`,
      needs: ["Cédula o RNC", "Cuenta PayPal", "Una lección de muestra en video"],
    },
  ];

  return (
    <div>
      <section className="bg-brand-gradient py-14 text-white">
        <div className="mx-auto max-w-4xl px-4">
          <h1 className="text-4xl font-extrabold">Únete a {tenant.name}</h1>
          <p className="mt-4 max-w-2xl text-lg text-white/85">
            Llena tu solicitud, adjunta tus documentos y la revisamos. Te avisamos aquí mismo cuando esté aprobada.
          </p>
        </div>
      </section>
      <div className="mx-auto grid max-w-4xl gap-6 px-4 py-12 md:grid-cols-2">
        {options.map((o) => {
          const current = mine.find((a) => a.kind === o.kind);
          return (
            <div key={o.kind} className="card flex flex-col">
              <h2 className="text-xl font-bold">{o.title}</h2>
              <p className="mt-2 text-slate-600">{o.text}</p>
              <p className="mt-4 text-sm font-semibold">Ten a mano:</p>
              <ul className="mt-1 list-inside list-disc text-sm text-slate-600">
                {o.needs.map((n) => <li key={n}>{n}</li>)}
              </ul>
              <div className="mt-auto pt-6">
                {current && (
                  <p className="mb-3 text-sm">
                    Tu solicitud: <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLASS[current.status]}`}>{STATUS_LABEL[current.status]}</span>
                  </p>
                )}
                <Link className="btn w-full text-center" href={user ? `/registro/${KIND_SLUG[o.kind]}` : `/login?mode=registro&next=/registro/${KIND_SLUG[o.kind]}`}>
                  {current ? "Ver mi solicitud" : user ? "Empezar" : "Crear cuenta y empezar"}
                </Link>
              </div>
            </div>
          );
        })}
        <p className="text-sm text-slate-500 md:col-span-2">
          ¿Quieres enseñar dentro de una empresa que ya está en la plataforma? Postúlate desde el sitio de esa empresa, en “Enseñar”.
        </p>
      </div>
    </div>
  );
}
