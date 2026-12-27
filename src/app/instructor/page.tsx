import Link from "next/link";
import { requireInstructor } from "@/lib/auth";
import { OnboardingBanner } from "@/components/onboarding-banner";
import { REVIEW_LABEL, type EditableCourse } from "@/components/course-editor";
import { createInstructorCourse } from "./actions";

export const metadata = { title: "Panel del instructor" };

export default async function InstructorHome({ searchParams }: PageProps<"/instructor">) {
  const sp = await searchParams;
  const { supabase, user, tenant, instructor } = await requireInstructor();
  const { data: courses } = await supabase
    .from("courses")
    .select("id, title, slug, published, review_status, lessons(count)")
    .eq("tenant_id", tenant.id)
    .eq("instructor_id", user.id)
    .order("created_at", { ascending: false });

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <OnboardingBanner supabase={supabase} userId={user.id} kind="instructor" slug={tenant.slug} />
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <p className="text-sm text-slate-500">Panel del instructor</p>
          <h1 className="text-2xl font-bold">Hola, {instructor.display_name}</h1>
        </div>
        <div className="flex gap-2 text-sm">
          <Link className="btn-secondary" href="/instructor/ventas">Mis ventas</Link>
          <Link className="btn-secondary" href="/ensenar">Editar mi perfil</Link>
          <Link className="btn-secondary" href={`/instructores/${instructor.slug}`}>Ver perfil público</Link>
        </div>
      </div>
      <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
        <div>
          <h2 className="text-xl font-bold">Mis cursos</h2>
          {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
          <ul className="mt-4 space-y-3">
            {(courses ?? []).map((c) => {
              const status = c.published ? "Publicado" : REVIEW_LABEL[c.review_status as EditableCourse["review_status"]];
              const tone = c.published ? "bg-brand-100 text-brand-700" : c.review_status === "returned" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-600";
              return (
                <li key={c.id} className="card flex items-center justify-between gap-3">
                  <div>
                    <Link href={`/instructor/cursos/${c.id}`} className="font-bold hover:text-brand-700">{c.title}</Link>
                    <p className="text-sm text-slate-500">{(c.lessons as unknown as { count: number }[])[0]?.count ?? 0} lecciones</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${tone}`}>{status}</span>
                </li>
              );
            })}
            {!courses?.length && <li className="text-slate-500">Todavía no tienes cursos. Crea el primero.</li>}
          </ul>
        </div>
        <form action={createInstructorCourse} className="card h-fit space-y-3">
          <h2 className="font-bold">Nuevo curso</h2>
          <div><label className="label" htmlFor="title">Título</label><input className="input" id="title" name="title" required /></div>
          <div><label className="label" htmlFor="summary">Resumen corto</label><textarea className="input" id="summary" name="summary" rows={3} /></div>
          <button className="btn w-full">Crear curso</button>
          <p className="text-xs text-slate-500">Lo creas como borrador. Cuando esté listo, lo envías a revisión y lo publicamos.</p>
        </form>
      </div>
    </div>
  );
}
