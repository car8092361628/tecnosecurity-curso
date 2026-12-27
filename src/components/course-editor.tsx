import Link from "next/link";
import type { EditorArea } from "@/lib/auth";
import { addLesson, deleteCourse, deleteLesson, saveCourse, submitForReview, updateLesson } from "@/lib/course-actions";

export type EditableCourse = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  description: string;
  image_url: string | null;
  published: boolean;
  review_status: "draft" | "review" | "returned" | "approved";
  review_note: string;
  instructor_id: string | null;
  category_id: string | null;
  level: "todos" | "principiante" | "intermedio" | "avanzado";
  language: string;
  estimated_hours: number | null;
  what_you_learn: string;
  requirements: string;
  promo_video_url: string | null;
};
export type Category = { id: string; name: string };

export const LEVEL_LABEL: Record<EditableCourse["level"], string> = {
  todos: "Todos los niveles",
  principiante: "Principiante",
  intermedio: "Intermedio",
  avanzado: "Avanzado",
};
type Lesson = { id: string; position: number; title: string; video_url: string | null; content: string };

export const REVIEW_LABEL: Record<EditableCourse["review_status"], string> = {
  draft: "Borrador",
  review: "En revisión",
  returned: "Devuelto con comentarios",
  approved: "Aprobado",
};

function Hidden({ course, area }: { course: EditableCourse; area: EditorArea }) {
  return (
    <>
      <input type="hidden" name="course_id" value={course.id} />
      <input type="hidden" name="area" value={area} />
    </>
  );
}

export function CourseEditor({
  course,
  lessons,
  area,
  sp,
  instructorName,
  categories,
}: {
  course: EditableCourse;
  lessons: Lesson[];
  area: EditorArea;
  sp: Record<string, string | string[] | undefined>;
  instructorName?: string | null;
  categories: Category[];
}) {
  const base = area === "admin" ? `/admin/cursos/${course.id}` : `/instructor/cursos/${course.id}`;
  const canSubmit = area === "instructor" && (course.review_status === "draft" || course.review_status === "returned");
  const canDelete = area === "admin" || (!course.published && course.review_status !== "approved");

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={area === "admin" ? "/admin" : "/instructor"} className="text-sm text-slate-500 hover:underline">← {area === "admin" ? "Cursos" : "Mis cursos"}</Link>
          <h1 className="text-2xl font-bold">{course.title}</h1>
          {instructorName && <p className="text-sm text-slate-500">Instructor: {instructorName}</p>}
        </div>
        <div className="flex gap-2">
          <Link className="btn" href={`${base}/examen`}>Examen final</Link>
          {course.published && <Link className="btn-secondary" href={`/cursos/${course.slug}`}>Ver en el sitio</Link>}
        </div>
      </div>
      {sp.ok === "revision" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Curso enviado a revisión. Te avisaremos aquí cuando esté aprobado.</p>}
      {sp.ok === "1" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      {area === "instructor" && (
        <div className={`rounded-2xl border p-4 ${course.review_status === "returned" ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
          <p className="text-sm">
            Estado: <strong>{course.published ? "Publicado" : REVIEW_LABEL[course.review_status]}</strong>
          </p>
          {course.review_status === "returned" && course.review_note && (
            <p className="mt-2 whitespace-pre-line text-sm text-amber-900">Comentarios del revisor: {course.review_note}</p>
          )}
          {course.review_status === "review" && <p className="mt-1 text-sm text-slate-500">El equipo está revisando tu curso. Puedes seguir editándolo mientras tanto.</p>}
          {canSubmit && (
            <form action={submitForReview} className="mt-3">
              <Hidden course={course} area={area} />
              <button className="btn">Enviar a revisión</button>
            </form>
          )}
        </div>
      )}

      <form action={saveCourse} className="card grid gap-4 md:grid-cols-2">
        <Hidden course={course} area={area} />
        <div><label className="label">Título</label><input className="input" name="title" defaultValue={course.title} required /></div>
        <div><label className="label">Dirección</label><input className="input" name="slug" defaultValue={course.slug} required /></div>
        <div className="md:col-span-2"><label className="label">Resumen corto</label><input className="input" name="summary" defaultValue={course.summary} /></div>
        <div className="md:col-span-2"><label className="label">Descripción completa</label><textarea className="input" name="description" rows={6} defaultValue={course.description} /></div>
        <div className="md:col-span-2"><label className="label">Imagen (URL)</label><input className="input" name="image_url" defaultValue={course.image_url ?? ""} /></div>
        <div>
          <label className="label">Categoría</label>
          <select className="input" name="category_id" defaultValue={course.category_id ?? ""}>
            <option value="">Sin categoría</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Nivel</label>
          <select className="input" name="level" defaultValue={course.level}>
            {Object.entries(LEVEL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div><label className="label">Duración aproximada (horas)</label><input className="input" name="estimated_hours" type="number" min={1} max={1000} defaultValue={course.estimated_hours ?? ""} /></div>
        <div><label className="label">Idioma</label><input className="input" name="language" defaultValue={course.language} /></div>
        <div className="md:col-span-2"><label className="label">Video de presentación (YouTube o Vimeo)</label><input className="input" name="promo_video_url" defaultValue={course.promo_video_url ?? ""} placeholder="https://www.youtube.com/watch?v=..." /></div>
        <div><label className="label">Qué aprenderás (una idea por línea)</label><textarea className="input" name="what_you_learn" rows={5} defaultValue={course.what_you_learn} placeholder={"Configurar un firewall\nDetectar intrusiones"} /></div>
        <div><label className="label">Requisitos (uno por línea)</label><textarea className="input" name="requirements" rows={5} defaultValue={course.requirements} placeholder={"Computadora con internet\nConocimientos básicos de redes"} /></div>
        {area === "admin" ? (
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="published" defaultChecked={course.published} /> Publicado (visible para todos)</label>
        ) : (
          <span />
        )}
        <div className="flex justify-end"><button className="btn">Guardar curso</button></div>
      </form>

      <section>
        <h2 className="text-xl font-bold">Lecciones</h2>
        <div className="mt-4 space-y-3">
          {lessons.map((l) => (
            <details key={l.id} className="card">
              <summary className="cursor-pointer font-semibold">{l.position}. {l.title}</summary>
              <form action={updateLesson} className="mt-4 grid gap-3 md:grid-cols-[80px_1fr]">
                <input type="hidden" name="id" value={l.id} />
                <Hidden course={course} area={area} />
                <div><label className="label">Orden</label><input className="input" name="position" type="number" min={1} defaultValue={l.position} /></div>
                <div><label className="label">Título</label><input className="input" name="title" defaultValue={l.title} required /></div>
                <div className="md:col-span-2"><label className="label">Video (YouTube, Vimeo u otro enlace)</label><input className="input" name="video_url" defaultValue={l.video_url ?? ""} /></div>
                <div className="md:col-span-2"><label className="label">Contenido o notas</label><textarea className="input" name="content" rows={4} defaultValue={l.content} /></div>
                <div className="md:col-span-2 flex justify-end"><button className="btn">Guardar lección</button></div>
              </form>
              <form action={deleteLesson} className="mt-2">
                <input type="hidden" name="id" value={l.id} />
                <Hidden course={course} area={area} />
                <button className="text-sm text-red-600 hover:underline">Eliminar lección</button>
              </form>
            </details>
          ))}
        </div>
        <form action={addLesson} className="card mt-4 grid gap-3">
          <h3 className="font-bold">Agregar lección</h3>
          <Hidden course={course} area={area} />
          <div><label className="label">Título</label><input className="input" name="title" required /></div>
          <div><label className="label">Video (YouTube, Vimeo u otro enlace)</label><input className="input" name="video_url" placeholder="https://www.youtube.com/watch?v=..." /></div>
          <div><label className="label">Contenido o notas</label><textarea className="input" name="content" rows={3} /></div>
          <div className="flex justify-end"><button className="btn">Agregar</button></div>
        </form>
      </section>

      {canDelete && (
        <form action={deleteCourse} className="border-t border-slate-200 pt-6">
          <Hidden course={course} area={area} />
          <button className="text-sm text-red-600 hover:underline">Eliminar este curso y todas sus lecciones</button>
        </form>
      )}
    </div>
  );
}
