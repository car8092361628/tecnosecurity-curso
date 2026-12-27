import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { addLesson, deleteCourse, deleteLesson, updateCourse, updateLesson } from "../../actions";

export default async function EditCourse({ params, searchParams }: PageProps<"/admin/cursos/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, tenant } = await requireAdmin();
  const { data: course } = await supabase.from("courses").select("*").eq("id", id).eq("tenant_id", tenant.id).maybeSingle();
  if (!course) notFound();
  const { data: lessons } = await supabase.from("lessons").select("*").eq("course_id", id).order("position");

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{course.title}</h1>
        <div className="flex gap-2">
          <Link className="btn" href={`/admin/cursos/${course.id}/examen`}>Examen final</Link>
          {course.published && <Link className="btn-secondary" href={`/cursos/${course.slug}`}>Ver en el sitio</Link>}
        </div>
      </div>
      {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <form action={updateCourse} className="card grid gap-4 md:grid-cols-2">
        <input type="hidden" name="id" value={course.id} />
        <div><label className="label">Título</label><input className="input" name="title" defaultValue={course.title} required /></div>
        <div><label className="label">Dirección</label><input className="input" name="slug" defaultValue={course.slug} required /></div>
        <div className="md:col-span-2"><label className="label">Resumen corto</label><input className="input" name="summary" defaultValue={course.summary} /></div>
        <div className="md:col-span-2"><label className="label">Descripción completa</label><textarea className="input" name="description" rows={6} defaultValue={course.description} /></div>
        <div className="md:col-span-2"><label className="label">Imagen (URL)</label><input className="input" name="image_url" defaultValue={course.image_url ?? ""} /></div>
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="published" defaultChecked={course.published} /> Publicado (visible para todos)</label>
        <div className="flex justify-end"><button className="btn">Guardar curso</button></div>
      </form>

      <section>
        <h2 className="text-xl font-bold">Lecciones</h2>
        <div className="mt-4 space-y-3">
          {(lessons ?? []).map((l) => (
            <details key={l.id} className="card">
              <summary className="cursor-pointer font-semibold">{l.position}. {l.title}</summary>
              <form action={updateLesson} className="mt-4 grid gap-3 md:grid-cols-[80px_1fr]">
                <input type="hidden" name="id" value={l.id} />
                <input type="hidden" name="course_id" value={course.id} />
                <div><label className="label">Orden</label><input className="input" name="position" type="number" min={1} defaultValue={l.position} /></div>
                <div><label className="label">Título</label><input className="input" name="title" defaultValue={l.title} required /></div>
                <div className="md:col-span-2"><label className="label">Video (YouTube, Vimeo u otro enlace)</label><input className="input" name="video_url" defaultValue={l.video_url ?? ""} /></div>
                <div className="md:col-span-2"><label className="label">Contenido o notas</label><textarea className="input" name="content" rows={4} defaultValue={l.content} /></div>
                <div className="md:col-span-2 flex justify-end"><button className="btn">Guardar lección</button></div>
              </form>
              <form action={deleteLesson} className="mt-2">
                <input type="hidden" name="id" value={l.id} />
                <input type="hidden" name="course_id" value={course.id} />
                <button className="text-sm text-red-600 hover:underline">Eliminar lección</button>
              </form>
            </details>
          ))}
        </div>
        <form action={addLesson} className="card mt-4 grid gap-3">
          <h3 className="font-bold">Agregar lección</h3>
          <input type="hidden" name="course_id" value={course.id} />
          <div><label className="label">Título</label><input className="input" name="title" required /></div>
          <div><label className="label">Video (YouTube, Vimeo u otro enlace)</label><input className="input" name="video_url" placeholder="https://www.youtube.com/watch?v=..." /></div>
          <div><label className="label">Contenido o notas</label><textarea className="input" name="content" rows={3} /></div>
          <div className="flex justify-end"><button className="btn">Agregar</button></div>
        </form>
      </section>

      <form action={deleteCourse} className="border-t border-slate-200 pt-6">
        <input type="hidden" name="id" value={course.id} />
        <button className="text-sm text-red-600 hover:underline">Eliminar este curso y todas sus lecciones</button>
      </form>
    </div>
  );
}
