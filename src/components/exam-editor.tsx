import Link from "next/link";
import { requireCourseEditor, type EditorArea } from "@/lib/auth";
import { addQuestion, deleteQuestion, grantRetry, saveExam, updateQuestion } from "@/lib/exam-actions";

type Question = { id: string; position: number; prompt: string; options: string[]; correct_index: number };
type Attempt = {
  id: string;
  user_id: string;
  started_at: string;
  submitted_at: string | null;
  deadline: string;
  score: number | null;
  passed: boolean | null;
  certificate_code: string | null;
};

const OPTION_SLOTS = 5;

function OptionInputs({ options = [], correct = -1 }: { options?: string[]; correct?: number }) {
  return (
    <div className="space-y-2">
      <p className="label">Opciones (marca la correcta)</p>
      {Array.from({ length: Math.max(OPTION_SLOTS, options.length) }, (_, i) => (
        <label key={i} className="flex items-center gap-2">
          <input type="radio" name="correct" value={i} defaultChecked={i === correct} required />
          <input className="input" name="option" defaultValue={options[i] ?? ""} placeholder={`Opción ${i + 1}${i < 2 ? "" : " (opcional)"}`} />
        </label>
      ))}
    </div>
  );
}

export async function ExamEditor({ courseId, area, sp }: { courseId: string; area: EditorArea; sp: Record<string, string | string[] | undefined> }) {
  const { supabase, course, base } = await requireCourseEditor(courseId, area);
  const id = course.id;
  const { data: exam } = await supabase.from("exams").select("*").eq("course_id", id).maybeSingle();
  const [{ data: questions }, { data: attempts }] = exam
    ? await Promise.all([
        supabase.from("exam_questions").select("id, position, prompt, options, correct_index").eq("exam_id", exam.id).order("position").order("created_at"),
        supabase.from("exam_attempts").select("id, user_id, started_at, submitted_at, deadline, score, passed, certificate_code").eq("exam_id", exam.id).order("started_at", { ascending: false }).limit(300),
      ])
    : [{ data: [] as Question[] }, { data: [] as Attempt[] }];

  const userIds = [...new Set((attempts ?? []).map((a) => a.user_id))];
  const { data: people } = userIds.length
    ? await supabase.from("profiles").select("id, first_name, last_name").in("id", userIds)
    : { data: [] as { id: string; first_name: string; last_name: string }[] };
  const nameOf = new Map((people ?? []).map((p) => [p.id, `${p.first_name} ${p.last_name}`.trim() || "Alumno"]));
  const now = new Date();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={base} className="text-sm text-slate-500 hover:underline">← {course.title}</Link>
          <h1 className="text-2xl font-bold">Examen final</h1>
        </div>
        {exam?.published && <Link className="btn-secondary" href={`/cursos/${course.slug}/examen`}>Ver como alumno</Link>}
      </div>
      {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Examen guardado.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <form action={saveExam} className="card grid gap-4 md:grid-cols-3">
        <input type="hidden" name="course_id" value={course.id} /><input type="hidden" name="area" value={area} />
        <div className="md:col-span-3"><label className="label">Título</label><input className="input" name="title" defaultValue={exam?.title ?? "Examen final"} /></div>
        <div className="md:col-span-3"><label className="label">Instrucciones para el alumno</label><textarea className="input" name="instructions" rows={3} defaultValue={exam?.instructions ?? ""} /></div>
        <div><label className="label">Nota mínima para aprobar (%)</label><input className="input" name="pass_score" type="number" min={1} max={100} defaultValue={exam?.pass_score ?? 70} /></div>
        <div><label className="label">Tiempo por intento (minutos)</label><input className="input" name="time_limit_minutes" type="number" min={1} max={600} defaultValue={exam?.time_limit_minutes ?? 30} /></div>
        <div><label className="label">Intentos permitidos</label><input className="input" name="max_attempts" type="number" min={1} max={20} defaultValue={exam?.max_attempts ?? 2} /></div>
        <div><label className="label">Preguntas por intento</label><input className="input" name="questions_per_attempt" type="number" min={1} max={200} defaultValue={exam?.questions_per_attempt ?? ""} placeholder="Todas" /><p className="mt-1 text-xs text-slate-500">Se sacan al azar del banco de preguntas, distintas en cada intento. Vacío: todas, en orden aleatorio.</p></div>
        <div><label className="label">Modalidad del certificado</label>
          <select className="input" name="modality" defaultValue={exam?.modality ?? "teorico"}>
            <option value="teorico">Teórico</option>
            <option value="teorico-practico">Teórico-práctico</option>
          </select>
        </div>
        <div><label className="label">Horas del certificado (opcional)</label><input className="input" name="hours" type="number" min={1} defaultValue={exam?.hours ?? ""} /></div>
        <div className="flex flex-col justify-end gap-2 text-sm font-medium">
          <label className="flex items-center gap-2"><input type="checkbox" name="requires_lessons" defaultChecked={exam?.requires_lessons ?? true} /> Exigir todas las lecciones vistas</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="published" defaultChecked={exam?.published ?? false} /> Publicado (los alumnos pueden rendirlo)</label>
        </div>
        <div className="md:col-span-3 flex justify-end"><button className="btn">{exam ? "Guardar examen" : "Crear examen"}</button></div>
      </form>

      {exam && (
        <section>
          <h2 className="text-xl font-bold">Preguntas ({questions?.length ?? 0})</h2>
          <p className="mt-1 text-sm text-slate-500">Al aprobar, el alumno recibe su certificado automáticamente. Las respuestas correctas solo las ves tú.</p>
          <div className="mt-4 space-y-3">
            {((questions ?? []) as Question[]).map((q) => (
              <details key={q.id} className="card">
                <summary className="cursor-pointer font-semibold">{q.position}. {q.prompt} <span className="font-normal text-slate-500">· Correcta: {q.options[q.correct_index]}</span></summary>
                <form action={updateQuestion} className="mt-4 grid gap-3 md:grid-cols-[80px_1fr]">
                  <input type="hidden" name="id" value={q.id} />
                  <input type="hidden" name="course_id" value={course.id} /><input type="hidden" name="area" value={area} />
                  <div><label className="label">Orden</label><input className="input" name="position" type="number" min={1} defaultValue={q.position} /></div>
                  <div><label className="label">Pregunta</label><textarea className="input" name="prompt" rows={2} defaultValue={q.prompt} required /></div>
                  <div className="md:col-span-2"><OptionInputs options={q.options} correct={q.correct_index} /></div>
                  <div className="md:col-span-2 flex justify-end"><button className="btn">Guardar pregunta</button></div>
                </form>
                <form action={deleteQuestion} className="mt-2">
                  <input type="hidden" name="id" value={q.id} />
                  <input type="hidden" name="course_id" value={course.id} /><input type="hidden" name="area" value={area} />
                  <button className="text-sm text-red-600 hover:underline">Eliminar pregunta</button>
                </form>
              </details>
            ))}
          </div>
          <form action={addQuestion} className="card mt-4 grid gap-3">
            <h3 className="font-bold">Agregar pregunta</h3>
            <input type="hidden" name="course_id" value={course.id} /><input type="hidden" name="area" value={area} />
            <div><label className="label">Pregunta</label><textarea className="input" name="prompt" rows={2} required /></div>
            <OptionInputs />
            <div className="flex justify-end"><button className="btn">Agregar</button></div>
          </form>
        </section>
      )}

      {exam && (
        <section>
          <h2 className="text-xl font-bold">Resultados</h2>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3">Alumno</th><th className="p-3">Fecha</th><th className="p-3">Nota</th><th className="p-3">Resultado</th><th className="p-3">Certificado</th><th className="p-3" /></tr></thead>
              <tbody>
                {((attempts ?? []) as Attempt[]).map((a) => {
                  const open = !a.submitted_at && new Date(a.deadline) > now;
                  const expired = !a.submitted_at && !open;
                  return (
                    <tr key={a.id} className="border-t border-slate-100">
                      <td className="p-3">{nameOf.get(a.user_id) ?? "Alumno"}</td>
                      <td className="p-3">{new Date(a.started_at).toLocaleString("es")}</td>
                      <td className="p-3">{a.score ?? "—"}{a.score !== null && "%"}</td>
                      <td className="p-3">{open ? "En curso" : expired ? "Sin entregar" : a.passed ? <span className="font-semibold text-brand-700">Aprobado</span> : "No aprobado"}</td>
                      <td className="p-3 font-mono">{a.certificate_code ? <Link className="hover:underline" href={`/verificar/${a.certificate_code}`}>{a.certificate_code}</Link> : "—"}</td>
                      <td className="p-3">
                        {!a.passed && !open && (
                          <form action={grantRetry}>
                            <input type="hidden" name="course_id" value={course.id} /><input type="hidden" name="area" value={area} />
                            <input type="hidden" name="attempt_id" value={a.id} />
                            <button className="text-xs text-brand-700 hover:underline">Dar otro intento</button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!attempts?.length && <tr><td colSpan={6} className="p-6 text-center text-slate-500">Nadie ha rendido el examen todavía.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
