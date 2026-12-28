import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { tenantCourses } from "@/lib/tenant-courses";
import { lessonTitles, localizeCourses } from "@/lib/course-translations";

export const generateMetadata = pageMetadata("Mi calendario");

type Item = { lesson_id: string; course_id: string; course_slug: string; course_title: string; lesson_title: string; kind: "en_vivo" | "tarea"; at: string; submitted: boolean };

export default async function CalendarPage() {
  const { lang, t } = await getT();
  const { supabase, tenant } = await requireUser("/calendario");
  const now = new Date().getTime();
  const from = new Date(now - 14 * 86400000).toISOString();
  const to = new Date(now + 90 * 86400000).toISOString();
  const [{ data }, { ids }] = await Promise.all([
    supabase.rpc("my_calendar", { p_from: from, p_to: to }),
    tenantCourses(supabase, tenant.id),
  ]);
  const offered = new Set(ids);
  const rows = ((data ?? []) as Item[]).filter((i) => offered.has(i.course_id));
  const { data: courseRows } = await supabase.from("courses").select("id, title, language").in("id", [...new Set(rows.map((i) => i.course_id))]);
  const [courses, titles] = await Promise.all([localizeCourses(supabase, lang, courseRows ?? []), lessonTitles(supabase, lang, rows.map((i) => i.lesson_id))]);
  const courseTitle = new Map(courses.map((c) => [c.id, c.title]));
  const items = rows.map((i) => ({ ...i, course_title: courseTitle.get(i.course_id) ?? i.course_title, lesson_title: titles.get(i.lesson_id) ?? i.lesson_title }));
  const upcoming = items.filter((i) => new Date(i.at).getTime() >= now - 2 * 3600000);
  const past = items.filter((i) => new Date(i.at).getTime() < now - 2 * 3600000).reverse();

  const row = (i: Item) => {
    const late = i.kind === "tarea" && !i.submitted && new Date(i.at).getTime() < now;
    return (
      <li key={i.lesson_id} className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">{i.kind === "en_vivo" ? t("● Clase en vivo") : t("✎ Entrega de tarea")}</p>
          <Link href={`/cursos/${i.course_slug}/${i.lesson_id}`} className="font-bold hover:text-brand-700">{i.lesson_title}</Link>
          <p className="text-sm text-slate-500">{i.course_title}</p>
        </div>
        <div className="text-right text-sm">
          <p><LocalTime value={i.at} /></p>
          {i.kind === "tarea" && (
            <p className={i.submitted ? "text-brand-700" : late ? "font-semibold text-red-600" : "text-amber-700"}>
              {i.submitted ? t("Entregada") : late ? t("Atrasada") : t("Pendiente")}
            </p>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold">{t("Mi calendario")}</h1>
      <p className="mt-1 text-slate-600">{t("Clases en vivo y fechas de entrega de tus cursos, en tu hora local.")}</p>
      <h2 className="mt-8 text-xl font-bold">{t("Próximo")}</h2>
      {upcoming.length ? <ul className="mt-3 space-y-3">{upcoming.map(row)}</ul> : <p className="mt-2 text-slate-500">{t("No tienes clases ni entregas en los próximos 90 días.")}</p>}
      {past.length > 0 && (
        <>
          <h2 className="mt-10 text-xl font-bold">{t("Últimas dos semanas")}</h2>
          <ul className="mt-3 space-y-3">{past.map(row)}</ul>
        </>
      )}
    </div>
  );
}
