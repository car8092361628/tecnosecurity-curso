import Link from "next/link";
import type { EditorArea } from "@/lib/auth";
import {
  addLesson, addSection, deleteCourse, deleteLesson, deleteSection, renameSection, reorderCurriculum, saveCourse, submitForReview, updateLesson,
} from "@/lib/course-actions";
import { CurriculumSorter } from "@/components/curriculum-sorter";
import { FileUpload } from "@/components/file-upload";
import { VideoField } from "@/components/video-field";
import { bunnyUploadsConfigured } from "@/lib/bunny";
import { LocalDateTimeInput } from "@/components/local-time";
import { RichTextEditor } from "@/components/rich-text-editor";
import { KIND_ICON, KIND_LABEL, orderCurriculum, type LessonKind } from "@/lib/curriculum";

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
  price_cents: number;
  sequential: boolean;
};
export type Category = { id: string; name: string };

export const LEVEL_LABEL: Record<EditableCourse["level"], string> = {
  todos: "Todos los niveles",
  principiante: "Principiante",
  intermedio: "Intermedio",
  avanzado: "Avanzado",
};
export type EditorLesson = {
  id: string;
  position: number;
  title: string;
  video_url: string | null;
  content: string;
  section_id: string | null;
  kind: LessonKind;
  file_path: string | null;
  file_name: string | null;
  duration_minutes: number | null;
  is_preview: boolean;
  live_at: string | null;
  due_at: string | null;
};
export const LESSON_FIELDS = "id, position, title, video_url, content, section_id, kind, file_path, file_name, duration_minutes, is_preview, live_at, due_at";
export type EditorSection = { id: string; title: string; position: number };

export const REVIEW_LABEL: Record<EditableCourse["review_status"], string> = {
  draft: "Borrador",
  review: "En revisión",
  returned: "Devuelto con comentarios",
  approved: "Aprobado",
};

/** Un curso publicado que cambió queda en pausa para el público hasta que se vuelva a aprobar. */
export const isPaused = (c: { published: boolean; review_status: string }) => c.published && (c.review_status === "review" || c.review_status === "returned");
export const courseStatus = (c: { published: boolean; review_status: string }) =>
  isPaused(c) ? (c.review_status === "review" ? "Cambios en revisión" : "Cambios devueltos") : c.published ? "Publicado" : REVIEW_LABEL[c.review_status as EditableCourse["review_status"]];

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
  sections,
  area,
  sp,
  instructorName,
  categories,
}: {
  course: EditableCourse;
  lessons: EditorLesson[];
  sections: EditorSection[];
  area: EditorArea;
  sp: Record<string, string | string[] | undefined>;
  instructorName?: string | null;
  categories: Category[];
}) {
  const base = area === "admin" ? `/admin/cursos/${course.id}` : `/instructor/cursos/${course.id}`;
  const canSubmit = area === "instructor" && (course.review_status === "draft" || course.review_status === "returned");
  const canDelete = area === "admin" || (!course.published && course.review_status !== "approved");
  const { groups, flat } = orderCurriculum(sections, lessons);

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
          <Link className="btn-secondary" href={`${base}/calificaciones`}>Calificaciones</Link>
          {course.published && <Link className="btn-secondary" href={`/cursos/${course.slug}`}>Ver en el sitio</Link>}
        </div>
      </div>
      {sp.ok === "revision" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Curso enviado a revisión. Te avisaremos aquí cuando esté aprobado.</p>}
      {sp.ok === "orden" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Orden del temario guardado.</p>}
      {sp.ok === "1" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      {area === "admin" && isPaused(course) && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          El instructor cambió este curso después de aprobado y no se ofrece a nuevos alumnos. <Link className="font-semibold underline" href="/admin/revision">Aprobarlo o devolverlo</Link>
        </p>
      )}
      {area === "instructor" && (
        <div className={`rounded-2xl border p-4 ${course.review_status === "returned" ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}>
          <p className="text-sm">
            Estado: <strong>{courseStatus(course)}</strong>
          </p>
          {course.review_status === "returned" && course.review_note && (
            <p className="mt-2 whitespace-pre-line text-sm text-amber-900">Comentarios del revisor: {course.review_note}</p>
          )}
          {isPaused(course) && <p className="mt-1 text-sm text-slate-600">Cambiaste un curso ya aprobado: los alumnos inscritos siguen con acceso, pero no se ofrece a nuevos alumnos hasta que se apruebe.</p>}
          {course.published && course.review_status === "approved" && <p className="mt-1 text-sm text-slate-600">Si cambias el precio, los textos, las lecciones o el examen, el curso vuelve a revisión y deja de ofrecerse a nuevos alumnos hasta que se apruebe. Los inscritos no pierden el acceso.</p>}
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
        <div className="md:col-span-2"><label className="label">Descripción completa</label><RichTextEditor name="description" rows={8} defaultValue={course.description} /></div>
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
        <div>
          <label className="label">Precio en dólares (0 = gratis)</label>
          <input className="input" name="price" type="number" min={0} max={10000} step="0.01" defaultValue={(course.price_cents / 100).toFixed(2)} />
          <p className="mt-1 text-xs text-slate-500">Mínimo 1 USD si es pagado. Se cobra con PayPal o tarjeta.</p>
        </div>
        <span />
        <div className="md:col-span-2"><label className="label">Video de presentación (YouTube o Vimeo)</label><input className="input" name="promo_video_url" defaultValue={course.promo_video_url ?? ""} placeholder="https://www.youtube.com/watch?v=..." /></div>
        <div><label className="label">Qué aprenderás (una idea por línea)</label><textarea className="input" name="what_you_learn" rows={5} defaultValue={course.what_you_learn} placeholder={"Configurar un firewall\nDetectar intrusiones"} /></div>
        <div><label className="label">Requisitos (uno por línea)</label><textarea className="input" name="requirements" rows={5} defaultValue={course.requirements} placeholder={"Computadora con internet\nConocimientos básicos de redes"} /></div>
        <label className="flex items-start gap-2 text-sm font-medium md:col-span-2">
          <input type="checkbox" name="sequential" defaultChecked={course.sequential} className="mt-1" />
          <span>Lecciones en orden: el alumno abre cada lección después de completar las anteriores</span>
        </label>
        {area === "admin" ? (
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="published" defaultChecked={course.published} /> Publicado (visible para todos)</label>
        ) : (
          <span />
        )}
        <div className="flex justify-end"><button className="btn">Guardar curso</button></div>
      </form>

      <section id="temario" className="space-y-4">
        <div>
          <h2 className="text-xl font-bold">Temario</h2>
          <p className="text-sm text-slate-500">Agrupa las lecciones en secciones. Cada lección puede ser un video, una lectura, un archivo para descargar, una clase en vivo o una tarea con entrega.</p>
        </div>

        {groups.map((g) => (
          <div key={g.section?.id ?? "none"} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
            {g.section ? (
              <div className="flex flex-wrap items-end gap-2">
                <form action={renameSection} className="flex flex-1 items-end gap-2">
                  <Hidden course={course} area={area} />
                  <input type="hidden" name="id" value={g.section.id} />
                  <div className="flex-1"><label className="label">Sección</label><input className="input font-semibold" name="title" defaultValue={g.section.title} maxLength={120} required /></div>
                  <button className="btn-secondary">Renombrar</button>
                </form>
                <form action={deleteSection}>
                  <Hidden course={course} area={area} />
                  <input type="hidden" name="id" value={g.section.id} />
                  <button className="px-2 py-2 text-sm text-red-600 hover:underline" title="Las lecciones quedan sin sección">Borrar sección</button>
                </form>
              </div>
            ) : (
              <p className="font-semibold text-slate-600">{sections.length ? "Lecciones sin sección" : "Lecciones"}</p>
            )}
            <div className="mt-3 space-y-2">
              {g.lessons.map((l) => {
                const number = flat.indexOf(l) + 1;
                return (
                  <details key={l.id} className="card p-4">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 font-semibold">
                      <span className="text-slate-400">{number}.</span>
                      <span aria-hidden="true">{KIND_ICON[l.kind]}</span>
                      <span className="flex-1">{l.title}</span>
                      {l.is_preview && <span className="rounded bg-brand-50 px-2 py-0.5 text-xs text-brand-700">Vista previa</span>}
                      <span className="text-xs font-normal text-slate-500">{KIND_LABEL[l.kind]}{l.duration_minutes ? ` · ${l.duration_minutes} min` : ""}</span>
                    </summary>
                    <form action={updateLesson} className="mt-4">
                      <input type="hidden" name="id" value={l.id} />
                      <Hidden course={course} area={area} />
                      <LessonFields course={course} area={area} sections={sections} lesson={l} />
                      <div className="mt-3 flex justify-end"><button className="btn">Guardar lección</button></div>
                    </form>
                    <form action={deleteLesson} className="mt-2">
                      <input type="hidden" name="id" value={l.id} />
                      <Hidden course={course} area={area} />
                      <button className="text-sm text-red-600 hover:underline">Eliminar lección</button>
                    </form>
                  </details>
                );
              })}
              {g.lessons.length === 0 && <p className="text-sm text-slate-500">Esta sección todavía no tiene lecciones.</p>}
            </div>
          </div>
        ))}

        <form action={addSection} className="card flex flex-wrap items-end gap-3">
          <Hidden course={course} area={area} />
          <div className="flex-1"><label className="label">Nueva sección</label><input className="input" name="title" maxLength={120} required placeholder="Por ejemplo: Módulo 1 · Fundamentos" /></div>
          <button className="btn-secondary">Agregar sección</button>
        </form>

        <details className="card" open={lessons.length === 0}>
          <summary className="cursor-pointer font-bold">+ Agregar lección</summary>
          <form action={addLesson} className="mt-4">
            <Hidden course={course} area={area} />
            <LessonFields course={course} area={area} sections={sections} />
            <div className="mt-3 flex justify-end"><button className="btn">Agregar lección</button></div>
          </form>
        </details>

        {lessons.length > 1 && (
          <CurriculumSorter
            sections={[...sections].sort((a, b) => a.position - b.position).map((s) => ({ id: s.id, title: s.title }))}
            lessons={groups.flatMap((g) => g.lessons).map((l) => ({ id: l.id, title: l.title, section_id: sectionOf(l, sections) }))}
            action={reorderCurriculum}
            hidden={{ course_id: course.id, area }}
          />
        )}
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

const sectionOf = (l: EditorLesson, sections: EditorSection[]) => (l.section_id && sections.some((s) => s.id === l.section_id) ? l.section_id : null);

function LessonFields({ course, area, sections, lesson }: { course: EditableCourse; area: EditorArea; sections: EditorSection[]; lesson?: EditorLesson }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="md:col-span-2"><label className="label">Título</label><input className="input" name="title" defaultValue={lesson?.title} required maxLength={200} /></div>
      <div>
        <label className="label">Tipo de lección</label>
        <select className="input" name="kind" defaultValue={lesson?.kind ?? "video"}>
          {(Object.keys(KIND_LABEL) as LessonKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
      </div>
      <div>
        <label className="label">Sección</label>
        <select className="input" name="section_id" defaultValue={lesson?.section_id ?? ""}>
          <option value="">Sin sección</option>
          {[...sections].sort((a, b) => a.position - b.position).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </div>
      <div className="md:col-span-2"><VideoField courseId={course.id} area={area} defaultValue={lesson?.video_url ?? ""} uploads={bunnyUploadsConfigured()} /></div>
      <div><label className="label">Duración (minutos)</label><input className="input" name="duration_minutes" type="number" min={1} max={1440} defaultValue={lesson?.duration_minutes ?? ""} /></div>
      <div><label className="label">Fecha de la clase en vivo o fecha límite de la tarea (opcional)</label><LocalDateTimeInput name="live_at" value={lesson?.live_at ?? lesson?.due_at ?? null} /></div>
      <div className="md:col-span-2"><label className="label">Contenido, lectura, notas o enunciado de la tarea</label><RichTextEditor name="content" rows={8} defaultValue={lesson?.content ?? ""} placeholder="Escriba el contenido. Use la barra para negritas, subtítulos, listas, enlaces, imágenes o tablas." /></div>
      <div className="md:col-span-2">
        <label className="label">Archivo (video corto, PDF, presentación…)</label>
        <FileUpload courseId={course.id} currentPath={lesson?.file_path ?? null} currentName={lesson?.file_name ?? null} />
      </div>
      <label className="flex items-center gap-2 text-sm font-medium md:col-span-2">
        <input type="checkbox" name="is_preview" defaultChecked={lesson?.is_preview} /> Vista previa gratis: cualquiera con cuenta puede verla sin inscribirse
      </label>
    </div>
  );
}
