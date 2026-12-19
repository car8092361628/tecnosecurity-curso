import Link from "next/link";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { getTenant, type Tenant } from "@/lib/tenant";

type CourseCard = { slug: string; title: string; summary: string; image_url: string | null };

const FEATURES = [
  { title: "Clases grabadas y en vivo", text: "Aprende a tu ritmo con lecciones en video y únete a las sesiones en vivo cuando haya." },
  { title: "Práctica real", text: "Laboratorios y ejercicios basados en situaciones que pasan en empresas de verdad." },
  { title: "Certificado verificable", text: "Cada certificado lleva un código único y un QR para que cualquier empresa compruebe que es auténtico." },
  { title: "Vigencia y actualización", text: "La tecnología cambia rápido: los certificados tienen vigencia y puedes renovarlos." },
];

export default async function Home() {
  let courses: CourseCard[] = [];
  let tenant: Tenant | null = null;
  if (isSupabaseConfigured()) {
    const supabase = await createClient();
    tenant = await getTenant();
    const { data } = await supabase
      .from("courses")
      .select("slug, title, summary, image_url")
      .eq("tenant_id", tenant.id)
      .eq("published", true)
      .order("created_at", { ascending: false });
    courses = data ?? [];
  }

  return (
    <>
      <section className="bg-brand-gradient pb-20 pt-16 text-white">
        <div className="mx-auto max-w-6xl px-4">
          <p className="font-semibold text-white/80">Cursos de {tenant?.name ?? "TecnoSecurity"}</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-extrabold leading-tight md:text-5xl">
            {tenant?.hero_title || "Aprende habilidades que las empresas necesitan, con un certificado que se puede comprobar."}
          </h1>
          {(tenant?.hero_subtitle ?? "") && (
            <p className="mt-5 max-w-2xl text-lg text-white/85">{tenant?.hero_subtitle}</p>
          )}
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="#cursos" className="btn-light">Ver cursos</Link>
            <Link href="/verificar" className="rounded-lg border border-white/30 px-4 py-2 font-semibold hover:bg-white/10">
              Verificar un certificado
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto -mt-10 grid max-w-6xl gap-4 px-4 md:grid-cols-4">
        {FEATURES.map((f) => (
          <div key={f.title} className="card">
            <h3 className="font-bold">{f.title}</h3>
            <p className="mt-2 text-sm text-slate-600">{f.text}</p>
          </div>
        ))}
      </section>

      <section id="cursos" className="mx-auto max-w-6xl px-4 py-16">
        <h2 className="text-3xl font-bold">Cursos</h2>
        {!isSupabaseConfigured() ? (
          <SetupNotice />
        ) : courses.length === 0 ? (
          <p className="mt-4 text-slate-600">Pronto publicaremos los primeros cursos.</p>
        ) : (
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {courses.map((c) => (
              <Link key={c.slug} href={`/cursos/${c.slug}`} className="card group overflow-hidden p-0 transition hover:shadow-md">
                <div className="aspect-video bg-brand-gradient">
                  {c.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.image_url} alt="" className="h-full w-full object-cover" />
                  )}
                </div>
                <div className="p-5">
                  <h3 className="text-lg font-bold group-hover:text-brand-700">{c.title}</h3>
                  <p className="mt-2 text-sm text-slate-600">{c.summary}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="bg-white py-16">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-3xl font-bold">¿Cómo funciona el certificado?</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <div><p className="text-4xl font-extrabold text-brand-gradient">1</p><h3 className="mt-2 font-bold">Completa el curso</h3><p className="text-sm text-slate-600">Ve las lecciones y realiza las actividades.</p></div>
            <div><p className="text-4xl font-extrabold text-brand-gradient">2</p><h3 className="mt-2 font-bold">Recibe tu código</h3><p className="text-sm text-slate-600">Tu certificado tiene un código único y un QR.</p></div>
            <div><p className="text-4xl font-extrabold text-brand-gradient">3</p><h3 className="mt-2 font-bold">Compártelo</h3><p className="text-sm text-slate-600">Descárgalo en PDF y agrégalo a LinkedIn. Cualquiera puede verificarlo.</p></div>
          </div>
        </div>
      </section>
    </>
  );
}
