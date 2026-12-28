import { getT } from "@/i18n/server";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { localizeCourses } from "@/lib/course-translations";
import { KIND_TITLE, recordSummary, type AcademicKind, type AcademicRecord } from "@/lib/academico";

export async function generateMetadata({ params }: PageProps<"/instructores/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const { supabase, tenant } = await getCurrentUser();
  const { data } = await supabase
    .from("instructors")
    .select("display_name, headline, photo_url")
    .eq("tenant_id", tenant.id)
    .eq("slug", slug)
    .eq("status", "approved")
    .maybeSingle();
  const { t } = await getT();
  if (!data) return { title: t("Instructor no encontrado") };
  const description = (data.headline || t("Cursos de {name}", { name: data.display_name })).slice(0, 160);
  return { title: data.display_name, description, openGraph: { type: "profile", title: data.display_name, description, images: data.photo_url ? [data.photo_url] : undefined } };
}

export default async function InstructorProfile({ params }: PageProps<"/instructores/[slug]">) {
  const { slug } = await params;
  const { supabase, tenant } = await getCurrentUser();
  const { lang, t, tr } = await getT();
  const { data: ins } = await supabase
    .from("instructors")
    .select("user_id, display_name, headline, specialty, bio, photo_url, website, status")
    .eq("tenant_id", tenant.id)
    .eq("slug", slug)
    .maybeSingle();
  if (!ins || ins.status !== "approved") notFound();
  const { data: courseRows } = await supabase
    .from("courses")
    .select("id, title, slug, summary, language")
    .eq("tenant_id", tenant.id)
    .eq("instructor_id", ins.user_id)
    .eq("published", true)
    .order("created_at", { ascending: false });
  const courses = await localizeCourses(supabase, lang, courseRows ?? []);
  // Solo formación verificada y vigente, sin documentos (si academico.sql aún no se ejecutó, no se muestra nada).
  const { data: academicData } = await supabase.rpc("public_academic_records", { p_user: ins.user_id });
  const academic = (academicData ?? []) as Omit<AcademicRecord, "id" | "user_id" | "document_path" | "document_name" | "verified" | "created_at" | "description">[];

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        {ins.photo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={ins.photo_url} alt="" className="h-32 w-32 shrink-0 rounded-full object-cover" />
        ) : (
          <div className="bg-brand-gradient flex h-32 w-32 shrink-0 items-center justify-center rounded-full text-4xl font-bold text-white">
            {ins.display_name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-brand-700">{t("Instructor")}</p>
          <h1 className="text-3xl font-extrabold">{ins.display_name}</h1>
          {ins.headline && <p className="mt-1 text-lg text-slate-600">{ins.headline}</p>}
          {ins.specialty && <p className="mt-2 text-sm text-slate-500">{t("Enseña: {specialty}", { specialty: ins.specialty })}</p>}
          {ins.website && <a className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline" href={ins.website} target="_blank" rel="noopener noreferrer nofollow">{t("Sitio web")}</a>}
        </div>
      </div>
      <p className="mt-8 whitespace-pre-line text-slate-700">{ins.bio}</p>
      {academic.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xl font-bold">{t("Formación verificada")}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {(["degree", "certification", "experience"] as AcademicKind[]).map((k) => {
              const items = academic.filter((r) => r.kind === k);
              if (items.length === 0) return null;
              return (
                <div key={k}>
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{tr(KIND_TITLE[k])}</h3>
                  <ul className="mt-2 space-y-2">
                    {items.map((r, i) => (
                      <li key={i} className="text-sm">
                        <p className="font-semibold">{r.title} <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700" title={t("Documento revisado por la plataforma")}>{t("✓ Verificado")}</span></p>
                        <p className="text-slate-600">{recordSummary(r, lang, tr)}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <h2 className="mt-10 text-xl font-bold">{t("Cursos de {name}", { name: ins.display_name })}</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {courses.map((c) => (
          <Link key={c.id} href={`/cursos/${c.slug}`} className="card hover:border-brand-400">
            <h3 className="font-bold">{c.title}</h3>
            <p className="mt-1 text-sm text-slate-600">{c.summary}</p>
          </Link>
        ))}
        {!courses.length && <p className="text-slate-500">{t("Pronto publicará su primer curso.")}</p>}
      </div>
      <p className="mt-10 text-center text-xs text-slate-400">
        {t("¿Algo anda mal con este instructor?")} <Link className="underline hover:text-slate-600" href={`/denunciar?tipo=instructor&id=${ins.user_id}`} rel="nofollow">{t("Denunciar")}</Link>
      </p>
    </div>
  );
}
