import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { courseStatus, isPaused } from "@/components/course-editor";
import { createCourse } from "./actions";

export const metadata = { title: "Administrar cursos" };

export default async function AdminHome({ searchParams }: PageProps<"/admin">) {
  const { supabase, tenant } = await requireAdmin();
  const sp = await searchParams;
  const [{ data: courses }, { data: licenseData }] = await Promise.all([
    supabase
      .from("courses")
      .select("id, title, slug, published, review_status, lessons(count)")
      .eq("tenant_id", tenant.id)
      .order("created_at", { ascending: false }),
    supabase.from("course_licenses").select("seats, courses(id, title, slug, published)").eq("tenant_id", tenant.id),
  ]);
  const licensed = ((licenseData ?? []) as unknown as { seats: number | null; courses: { id: string; title: string; slug: string; published: boolean } | null }[])
    .filter((l) => l.courses)
    .sort((a, b) => a.courses!.title.localeCompare(b.courses!.title, "es"));

  return (
    <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
      <div>
        <h1 className="text-2xl font-bold">Cursos</h1>
        {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
        <ul className="mt-4 space-y-3">
          {(courses ?? []).map((c) => (
            <li key={c.id} className="card flex items-center justify-between">
              <div>
                <Link href={`/admin/cursos/${c.id}`} className="font-bold hover:text-brand-700">{c.title}</Link>
                <p className="text-sm text-slate-500">/{c.slug} · {(c.lessons as unknown as { count: number }[])[0]?.count ?? 0} lecciones</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${c.published && !isPaused(c) ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600"}`}>
                {courseStatus(c)}
              </span>
            </li>
          ))}
          {!courses?.length && <li className="text-slate-500">Todavía no hay cursos. Crea el primero.</li>}
        </ul>
        {licensed.length > 0 && (
          <>
            <h2 className="mt-10 text-xl font-bold">Del catálogo</h2>
            <p className="mt-1 text-sm text-slate-600">Cursos de otros instructores habilitados para tu empresa. Asígnalos a tus grupos desde Alumnos.</p>
            <ul className="mt-4 space-y-3">
              {licensed.map(({ seats, courses: c }) => (
                <li key={c!.id} className="card flex items-center justify-between">
                  <div>
                    <Link href={`/cursos/${c!.slug}`} className="font-bold hover:text-brand-700">{c!.title}</Link>
                    <p className="text-sm text-slate-500">{seats ? `${seats} cupos` : "Sin límite de cupos"}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${c!.published ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600"}`}>
                    {c!.published ? "Disponible" : "No publicado"}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <form action={createCourse} className="card h-fit space-y-3">
        <h2 className="font-bold">Nuevo curso</h2>
        <div><label className="label" htmlFor="title">Título</label><input className="input" id="title" name="title" required /></div>
        <div><label className="label" htmlFor="slug">Dirección (opcional)</label><input className="input" id="slug" name="slug" placeholder="hacking-etico-basico" /></div>
        <div><label className="label" htmlFor="summary">Resumen corto</label><textarea className="input" id="summary" name="summary" rows={3} /></div>
        <button className="btn w-full">Crear curso</button>
      </form>
    </div>
  );
}
