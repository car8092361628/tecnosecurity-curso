import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { CourseCard } from "@/components/course-card";
import { getTenant } from "@/lib/tenant";
import { withCatalogData } from "@/lib/catalog";
import { localizeCourses } from "@/lib/course-translations";
import { tenantCourses, withLicensePrice } from "@/lib/tenant-courses";

export const generateMetadata = pageMetadata("Catálogo de cursos");

const LEVELS = [
  ["", "Todos los niveles"],
  ["principiante", "Principiante"],
  ["intermedio", "Intermedio"],
  ["avanzado", "Avanzado"],
] as const;
const DURATIONS = [
  ["", "Cualquier duración"],
  ["corto", "Menos de 5 horas"],
  ["medio", "De 5 a 20 horas"],
  ["largo", "Más de 20 horas"],
] as const;
const PRICES = [
  ["", "Gratis y pagados"],
  ["gratis", "Solo gratis"],
  ["pago", "Solo pagados"],
] as const;
const SORTS = [
  ["populares", "Más populares"],
  ["valorados", "Mejor valorados"],
  ["recientes", "Más recientes"],
] as const;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function CatalogPage({ searchParams }: PageProps<"/cursos">) {
  const { lang, t } = await getT();
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const sp = await searchParams;
  const q = one(sp.q).trim().slice(0, 80);
  const cat = one(sp.categoria);
  const level = one(sp.nivel);
  const duration = one(sp.duracion);
  const sort = one(sp.orden) || "populares";
  const price = one(sp.precio);

  const supabase = await createClient();
  const tenant = await getTenant();
  const { data: categories } = await supabase.from("categories").select("id, slug, name").eq("tenant_id", tenant.id).order("position").order("name");
  const category = (categories ?? []).find((c) => c.slug === cat);
  const { ids } = await tenantCourses(supabase, tenant.id);

  let query = supabase
    .from("courses")
    .select("id, tenant_id, slug, title, summary, language, image_url, level, estimated_hours, instructor_id, created_at, price_cents")
    .in("id", ids)
    .eq("published", true);
  if (q) {
    // Quita los caracteres que usa la sintaxis de filtros de PostgREST.
    const term = q.replace(/[%,()*\\]/g, " ");
    // También busca en los títulos y resúmenes traducidos al idioma de la visita.
    const { data: translated } = await supabase
      .from("course_translation_items")
      .select("course_id")
      .eq("kind", "course")
      .eq("lang", lang)
      .eq("reviewed", true)
      .in("course_id", ids)
      .or(`data->>title.ilike.%${term}%,data->>summary.ilike.%${term}%`);
    const byTranslation = translated?.length ? `,id.in.(${translated.map((r) => r.course_id).join(",")})` : "";
    query = query.or(`title.ilike.%${term}%,summary.ilike.%${term}%${byTranslation}`);
  }
  if (category) query = query.eq("category_id", category.id);
  if (["principiante", "intermedio", "avanzado"].includes(level)) query = query.in("level", [level, "todos"]);
  if (price === "gratis") query = query.eq("price_cents", 0);
  if (price === "pago") query = query.gt("price_cents", 0);
  if (duration === "corto") query = query.lt("estimated_hours", 5);
  if (duration === "medio") query = query.gte("estimated_hours", 5).lte("estimated_hours", 20);
  if (duration === "largo") query = query.gt("estimated_hours", 20);
  const { data } = await query.order("created_at", { ascending: false }).limit(200);

  const courses = await withCatalogData(supabase, tenant.id, withLicensePrice(await localizeCourses(supabase, lang, data ?? []), tenant.id));
  if (sort === "populares") courses.sort((a, b) => b.students - a.students);
  if (sort === "valorados") courses.sort((a, b) => (Number(b.rating_avg) || 0) - (Number(a.rating_avg) || 0) || b.rating_count - a.rating_count);

  const link = (changes: Record<string, string>) => {
    const p = new URLSearchParams({ q, categoria: cat, nivel: level, duracion: duration, precio: price, orden: sort, ...changes });
    for (const [k, v] of [...p.entries()]) if (!v || (k === "orden" && v === "populares")) p.delete(k);
    const s = p.toString();
    return s ? `/cursos?${s}` : "/cursos";
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-3xl font-bold">{t("Catálogo de cursos")}</h1>
      <form className="mt-6 flex flex-wrap gap-3" action="/cursos">
        <input className="input min-w-60 flex-1" name="q" defaultValue={q} placeholder={t("Buscar por tema, por ejemplo: firewall")} />
        {cat && <input type="hidden" name="categoria" value={cat} />}
        <select className="input w-auto" name="nivel" defaultValue={level}>
          {LEVELS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
        <select className="input w-auto" name="duracion" defaultValue={duration}>
          {DURATIONS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
        <select className="input w-auto" name="precio" defaultValue={price}>
          {PRICES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
        <select className="input w-auto" name="orden" defaultValue={sort}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
        </select>
        <button className="btn">{t("Buscar")}</button>
      </form>

      {(categories ?? []).length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <Link href={link({ categoria: "" })} className={`rounded-full border px-3 py-1 ${!category ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-slate-200 hover:border-brand-400"}`}>{t("Todas")}</Link>
          {(categories ?? []).map((c) => (
            <Link key={c.id} href={link({ categoria: c.slug })} className={`rounded-full border px-3 py-1 ${category?.id === c.id ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-slate-200 hover:border-brand-400"}`}>{c.name}</Link>
          ))}
        </div>
      )}

      <p className="mt-6 text-sm text-slate-500">{t(courses.length === 1 ? "{n} curso" : "{n} cursos", { n: courses.length })}</p>
      {courses.length === 0 ? (
        <p className="mt-4 text-slate-600">{t("No encontramos cursos con esos filtros.")} <Link className="text-brand-700 hover:underline" href="/cursos">{t("Ver todos")}</Link></p>
      ) : (
        <div className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {courses.map((c) => <CourseCard key={c.id} c={c} />)}
        </div>
      )}
    </div>
  );
}
