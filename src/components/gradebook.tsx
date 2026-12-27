import Link from "next/link";
import { requireCourseEditor, type EditorArea } from "@/lib/auth";
import { gradeSubmission } from "@/lib/grade-actions";
import { assignmentAverage, loadGradebook, personName } from "@/lib/gradebook";

type Submission = {
  id: string;
  lesson_id: string;
  user_id: string;
  body: string;
  file_path: string | null;
  file_name: string | null;
  submitted_at: string;
  grade: number | null;
  feedback: string;
};

const cellGrade = (g: number | null | undefined) =>
  g === undefined ? <span className="text-slate-300">—</span> : g === null ? <span className="text-amber-700">Por calificar</span> : g;

export async function Gradebook({ courseId, area, sp }: { courseId: string; area: EditorArea; sp: Record<string, string | string[] | undefined> }) {
  const { supabase, course, base } = await requireCourseEditor(courseId, area);
  const [{ rows, tasks }, { data: subData }] = await Promise.all([
    loadGradebook(supabase, course.id),
    supabase
      .from("assignment_submissions")
      .select("id, lesson_id, user_id, body, file_path, file_name, submitted_at, grade, feedback")
      .eq("course_id", course.id)
      .order("submitted_at", { ascending: false })
      .limit(300),
  ]);
  const submissions = ((subData ?? []) as Submission[]).sort((a, b) => Number(a.grade !== null) - Number(b.grade !== null));
  const paths = submissions.map((s) => s.file_path).filter((p): p is string => Boolean(p));
  const { data: signed } = paths.length ? await supabase.storage.from("submissions").createSignedUrls(paths, 60 * 60) : { data: [] };
  const urlOf = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
  const nameOf = new Map(rows.map((r) => [r.user_id, personName(r)]));
  const taskTitle = new Map(tasks.map((t) => [t.id, t.title]));
  const pending = submissions.filter((s) => s.grade === null).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href={base} className="text-sm text-slate-500 hover:underline">← {course.title}</Link>
          <h1 className="text-2xl font-bold">Calificaciones</h1>
          <p className="text-sm text-slate-600">{rows.length} alumnos inscritos · {tasks.length} tareas · {pending} entregas por calificar</p>
        </div>
        <a className="btn" href={`/api/calificaciones/${course.id}`}>Descargar CSV (Excel)</a>
      </div>
      {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Nota guardada.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2">Alumno</th>
              <th className="px-3 py-2">Avance</th>
              {tasks.map((t) => <th key={t.id} className="px-3 py-2">{t.title}</th>)}
              {tasks.length > 1 && <th className="px-3 py-2">Promedio tareas</th>}
              <th className="px-3 py-2">Examen</th>
              <th className="px-3 py-2">Certificado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.user_id}>
                <td className="px-3 py-2">
                  <p className="font-medium">{personName(r)}</p>
                  <p className="text-xs text-slate-500">{r.email}{r.tenant_name ? ` · ${r.tenant_name}` : ""}</p>
                </td>
                <td className="px-3 py-2">{r.lessons_done}/{r.lessons_total}</td>
                {tasks.map((t) => <td key={t.id} className="px-3 py-2">{cellGrade(r.assignments[t.id])}</td>)}
                {tasks.length > 1 && <td className="px-3 py-2">{assignmentAverage(r, tasks) ?? "—"}</td>}
                <td className="px-3 py-2">{r.exam_score === null ? "—" : `${r.exam_score}%${r.exam_passed ? " ✓" : ""}`}</td>
                <td className="px-3 py-2">{r.certificate_code ? <Link className="font-semibold text-brand-700" href={`/verificar/${r.certificate_code}`}>{r.certificate_code}</Link> : "—"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td className="px-3 py-6 text-center text-slate-500" colSpan={5 + tasks.length}>Todavía no hay alumnos inscritos.</td></tr>}
          </tbody>
        </table>
      </div>

      <section id="entregas" className="space-y-3">
        <h2 className="text-xl font-bold">Entregas de tareas</h2>
        {tasks.length === 0 && <p className="text-sm text-slate-500">Este curso no tiene tareas. Agrega una lección de tipo «Tarea» en el temario.</p>}
        {tasks.length > 0 && submissions.length === 0 && <p className="text-sm text-slate-500">Todavía nadie entregó.</p>}
        <ul className="space-y-3">
          {submissions.map((s) => (
            <li key={s.id} className={`card space-y-3 ${s.grade === null ? "border-amber-300" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{nameOf.get(s.user_id) ?? "Alumno"} <span className="font-normal text-slate-500">· {taskTitle.get(s.lesson_id) ?? "Tarea"}</span></p>
                  <p className="text-xs text-slate-500">Entregada el {new Date(s.submitted_at).toLocaleString("es", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${s.grade === null ? "bg-amber-100 text-amber-800" : "bg-brand-100 text-brand-700"}`}>
                  {s.grade === null ? "Por calificar" : `Nota ${s.grade}`}
                </span>
              </div>
              {s.body && <p className="whitespace-pre-line rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{s.body}</p>}
              {s.file_path && urlOf.get(s.file_path) && (
                <a className="inline-block text-sm font-semibold text-brand-700 hover:underline" href={urlOf.get(s.file_path)!} target="_blank" rel="noreferrer">📎 {s.file_name}</a>
              )}
              <form action={gradeSubmission} className="grid gap-2 md:grid-cols-[120px_1fr_auto] md:items-end">
                <input type="hidden" name="area" value={area} />
                <input type="hidden" name="course_id" value={course.id} />
                <input type="hidden" name="id" value={s.id} />
                <div><label className="label">Nota (0-100)</label><input className="input" name="grade" type="number" min={0} max={100} defaultValue={s.grade ?? ""} /></div>
                <div><label className="label">Comentario para el alumno</label><input className="input" name="feedback" maxLength={5000} defaultValue={s.feedback} /></div>
                <button className="btn">Guardar</button>
              </form>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
