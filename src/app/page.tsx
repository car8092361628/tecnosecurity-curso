import { getT } from "@/i18n/server";
import Link from "next/link";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { getTenant, type Tenant } from "@/lib/tenant";
import { CourseCard, type CourseCardData } from "@/components/course-card";
import { withCatalogData } from "@/lib/catalog";
import { localizeCourses } from "@/lib/course-translations";
import { tenantCourses, withLicensePrice } from "@/lib/tenant-courses";

const FEATURES = [
  { title: "Clases grabadas y en vivo", text: "Aprende a tu ritmo con lecciones en video y únete a las sesiones en vivo cuando haya." },
  { title: "Práctica real", text: "Laboratorios y ejercicios basados en situaciones que pasan en empresas de verdad." },
  { title: "Certificado verificable", text: "Cada certificado lleva un código único y un QR para que cualquier empresa compruebe que es auténtico." },
  { title: "Vigencia y actualización", text: "La tecnología cambia rápido: los certificados tienen vigencia y puedes renovarlos." },
] as const;

export default async function Home() {
  const { lang, t, tr } = await getT();
  let courses: CourseCardData[] = [];
  let tenant: Tenant | null = null;
  if (isSupabaseConfigured()) {
    const supabase = await createClient();
    tenant = await getTenant();
    const { ids } = await tenantCourses(supabase, tenant.id);
    const { data } = await supabase
      .from("courses")
      .select("id, tenant_id, slug, title, summary, language, image_url, level, estimated_hours, instructor_id, price_cents")
      .in("id", ids)
      .eq("published", true)
      .order("created_at", { ascending: false })
      .limit(6);
    courses = await withCatalogData(supabase, tenant.id, withLicensePrice(await localizeCourses(supabase, lang, data ?? []), tenant.id));
  }

  return (
    <>
      <section className="bg-brand-gradient pb-20 pt-16 text-white">
        <div className="mx-auto max-w-6xl px-4">
          <p className="font-semibold text-white/80">{t("Cursos de {name}", { name: tenant?.name ?? "TecnoSecurity" })}</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-extrabold leading-tight md:text-5xl">
            {tr(tenant?.hero_title || "Aprende habilidades que las empresas necesitan, con un certificado que se puede comprobar.")}
          </h1>
          {(tenant?.hero_subtitle ?? "") && (
            <p className="mt-5 max-w-2xl text-lg text-white/85">{tr(tenant?.hero_subtitle ?? "")}</p>
          )}
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/cursos" className="btn-light">{t("Ver catálogo")}</Link>
            <Link href="/verificar" className="rounded-lg border border-white/30 px-4 py-2 font-semibold hover:bg-white/10">
              {t("Verificar un certificado")}
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto -mt-10 grid max-w-6xl gap-4 px-4 md:grid-cols-4">
        {FEATURES.map((f) => (
          <div key={f.title} className="card">
            <h2 className="text-base font-bold">{t(f.title)}</h2>
            <p className="mt-2 text-sm text-slate-600">{t(f.text)}</p>
          </div>
        ))}
      </section>

      <section id="cursos" className="mx-auto max-w-6xl px-4 py-16">
        <div className="flex items-end justify-between gap-4">
          <h2 className="text-3xl font-bold">{t("Cursos recientes")}</h2>
          <Link href="/cursos" className="font-semibold text-brand-700 hover:underline">{t("Ver todo el catálogo →")}</Link>
        </div>
        {!isSupabaseConfigured() ? (
          <SetupNotice />
        ) : courses.length === 0 ? (
          <p className="mt-4 text-slate-600">{t("Pronto publicaremos los primeros cursos.")}</p>
        ) : (
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {courses.map((c) => <CourseCard key={c.id} c={c} />)}
          </div>
        )}
      </section>

      <section className="bg-white py-16">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-3xl font-bold">{t("¿Cómo funciona el certificado?")}</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            <div><p className="text-4xl font-extrabold text-brand-gradient">1</p><h3 className="mt-2 font-bold">{t("Completa el curso")}</h3><p className="text-sm text-slate-600">{t("Ve las lecciones y realiza las actividades.")}</p></div>
            <div><p className="text-4xl font-extrabold text-brand-gradient">2</p><h3 className="mt-2 font-bold">{t("Recibe tu código")}</h3><p className="text-sm text-slate-600">{t("Tu certificado tiene un código único y un QR.")}</p></div>
            <div><p className="text-4xl font-extrabold text-brand-gradient">3</p><h3 className="mt-2 font-bold">{t("Compártelo")}</h3><p className="text-sm text-slate-600">{t("Descárgalo en PDF y agrégalo a LinkedIn. Cualquiera puede verificarlo.")}</p></div>
          </div>
        </div>
      </section>
    </>
  );
}
