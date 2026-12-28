import { getT, pageMetadata } from "@/i18n/server";
import { DATE_LOCALE } from "@/i18n/config";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { Countdown } from "./countdown";
import { tenantCourses } from "@/lib/tenant-courses";
import { courseText, orOriginal, sourceLang } from "@/lib/course-translations";
import { startExam, submitExam } from "./actions";

export const generateMetadata = pageMetadata("Examen");

type Attempt = { id: string; started_at: string; deadline: string; submitted_at: string | null; score: number | null; passed: boolean | null; certificate_code: string | null };
type Question = { id: string; position: number; prompt: string; options: string[] };

export default async function ExamPage({ params, searchParams }: PageProps<"/cursos/[slug]/examen">) {
  const { slug } = await params;
  const sp = await searchParams;
  const { lang, t } = await getT();
  const { supabase, user, tenant } = await requireUser(`/cursos/${slug}/examen`);

  const { ids } = await tenantCourses(supabase, tenant.id);
  const { data: course } = await supabase.from("courses").select("id, title, language").in("id", ids).eq("slug", slug).maybeSingle();
  if (!course) notFound();
  const { data: exam } = await supabase
    .from("exams")
    .select("id, title, instructions, pass_score, time_limit_minutes, max_attempts, requires_lessons, published")
    .eq("course_id", course.id)
    .maybeSingle();
  if (!exam || !exam.published) notFound();
  const text = await courseText(supabase, course, lang);
  course.title = text("course", course.id, "title", course.title);
  exam.title = text("exam", exam.id, "title", exam.title);
  exam.instructions = text("exam", exam.id, "instructions", exam.instructions);
  const { data: enrollment, error: enrollmentError } = await supabase.rpc("is_enrolled", { p_course: course.id });
  const enrolled = !enrollmentError && enrollment === true;

  const { data: attemptsData } = await supabase
    .from("exam_attempts")
    .select("id, started_at, deadline, submitted_at, score, passed, certificate_code")
    .eq("exam_id", exam.id)
    .eq("user_id", user.id)
    .order("started_at", { ascending: false });
  const attempts = (attemptsData ?? []) as Attempt[];
  const now = new Date();
  const open = enrolled ? attempts.find((a) => !a.submitted_at && new Date(a.deadline) > now) : undefined;
  const passed = attempts.find((a) => a.passed);
  const left = Math.max(0, exam.max_attempts - attempts.length);
  const error = typeof sp.error === "string" ? sp.error : null;
  const header = (
    <div>
      <Link href={`/cursos/${slug}`} className="text-sm text-slate-500 hover:underline">← {course.title}</Link>
      <h1 className="mt-2 text-3xl font-bold">{exam.title}</h1>
    </div>
  );

  // --- Rindiendo el examen ---
  const attemptId = typeof sp.intento === "string" ? sp.intento : null;
  if (attemptId && open && open.id === attemptId) {
    const { data: qs, error: questionsError } = await supabase.rpc("exam_attempt_questions", { p_attempt: attemptId });
    // La base solo entrega una pregunta traducida si su original no cambió: las opciones están en el mismo orden.
    const { data: translated } = lang === sourceLang(course.language) ? { data: null } : await supabase.rpc("exam_attempt_translations", { p_attempt: attemptId, p_lang: lang });
    const byId = new Map(((translated ?? []) as Pick<Question, "id" | "prompt" | "options">[]).map((q) => [q.id, q]));
    const questions = ((qs ?? []) as Question[]).map((q) => ({
      ...q,
      prompt: orOriginal(byId.get(q.id)?.prompt, q.prompt),
      options: q.options.map((o, i) => orOriginal(byId.get(q.id)?.options[i], o)),
    }));
    if (questionsError || !questions.length) {
      return (
        <div className="mx-auto max-w-3xl space-y-4 px-4 py-10">
          {header}
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("No pudimos cargar las preguntas. Verifica tu inscripción o vuelve a intentar.")}</p>
          <Link className="btn-secondary" href={`/cursos/${slug}/examen`}>{t("Volver al examen")}</Link>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        {header}
        <Countdown deadline={open.deadline} formId="exam-form" />
        <form id="exam-form" action={submitExam} className="mt-4 space-y-4">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="attempt_id" value={attemptId} />
          {questions.map((q, i) => (
            <fieldset key={q.id} className="card">
              <legend className="sr-only">{t("Pregunta {n}", { n: i + 1 })}</legend>
              <p className="font-semibold">{i + 1}. <span className="whitespace-pre-line">{q.prompt}</span></p>
              <div className="mt-3 space-y-2">
                {q.options.map((opt, j) => (
                  <label key={j} className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 hover:bg-slate-50 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
                    <input type="radio" name={`q_${q.id}`} value={j} className="mt-1" />
                    <span>{opt}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-slate-500">{t("Revisa tus respuestas antes de entregar. Las preguntas sin responder cuentan como incorrectas.")}</p>
            <button className="btn">{t("Entregar examen")}</button>
          </div>
        </form>
      </div>
    );
  }

  // --- Resultado de un intento ---
  const resultId = typeof sp.resultado === "string" ? sp.resultado : null;
  const result = resultId ? attempts.find((a) => a.id === resultId && a.submitted_at) : null;

  // --- Estado general ---
  let lessonsMissing = 0;
  if (enrolled && exam.requires_lessons && !passed) {
    const { data: lessons } = await supabase.from("lessons").select("id").eq("course_id", course.id);
    const ids = (lessons ?? []).map((l) => l.id);
    const { data: progress } = ids.length
      ? await supabase.from("progress").select("lesson_id").eq("user_id", user.id).in("lesson_id", ids)
      : { data: [] as { lesson_id: string }[] };
    lessonsMissing = ids.length - (progress?.length ?? 0);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      {header}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {result && (
        <div className={`rounded-2xl border-2 p-6 ${result.passed ? "border-brand-500 bg-brand-50" : "border-amber-400 bg-amber-50"}`}>
          <p className="text-sm font-bold uppercase tracking-wide">{result.passed ? t("¡Aprobaste!") : t("No alcanzaste la nota mínima")}</p>
          <p className="mt-2 text-4xl font-extrabold">{result.score}%</p>
          <p className="mt-1 text-sm text-slate-600">{t("Nota mínima: {n}%", { n: exam.pass_score })}</p>
          {result.passed && result.certificate_code && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Link className="btn" href="/mi-cuenta">{t("Ver mi certificado")}</Link>
              <Link className="btn-secondary" href={`/verificar/${result.certificate_code}`}>{t("Código {code}", { code: result.certificate_code })}</Link>
            </div>
          )}
        </div>
      )}

      {!result && passed && (
        <div className="rounded-2xl border-2 border-brand-500 bg-brand-50 p-6">
          <p className="font-bold">{t("Ya aprobaste este examen con {n}%.", { n: passed.score ?? 0 })}</p>
          <Link className="btn mt-4" href="/mi-cuenta">{t("Ver mi certificado")}</Link>
        </div>
      )}

      {!passed && (
        <div className="card space-y-4">
          {exam.instructions && <p className="whitespace-pre-line text-slate-700">{exam.instructions}</p>}
          <ul className="grid gap-2 text-sm text-slate-700 sm:grid-cols-3">
            <li className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">{t("Tiempo")}</span><strong>{t("{n} minutos", { n: exam.time_limit_minutes })}</strong></li>
            <li className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">{t("Nota mínima")}</span><strong>{exam.pass_score}%</strong></li>
            <li className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">{t("Intentos restantes")}</span><strong>{open ? t("En curso") : t("{n} de {total}", { n: left, total: exam.max_attempts })}</strong></li>
          </ul>
          {!enrolled ? (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{t("Necesitas una inscripción vigente para rendir o continuar el examen.")} <Link className="font-semibold underline" href={`/cursos/${slug}`}>{t("Ir al curso")}</Link></p>
          ) : open ? (
            <Link className="btn" href={`/cursos/${slug}/examen?intento=${open.id}`}>{t("Continuar examen")}</Link>
          ) : lessonsMissing > 0 ? (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              {t(lessonsMissing === 1 ? "Te falta {n} lección por ver antes de rendir el examen." : "Te faltan {n} lecciones por ver antes de rendir el examen.", { n: lessonsMissing })} <Link className="font-semibold underline" href={`/cursos/${slug}`}>{t("Ir al curso")}</Link>
            </p>
          ) : left === 0 ? (
            <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">{t("Ya usaste todos tus intentos. Si necesitas otra oportunidad, escribe al administrador del curso.")}</p>
          ) : (
            <form action={startExam}>
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="exam_id" value={exam.id} />
              <p className="mb-3 text-sm text-slate-500">{t("Al pulsar el botón empieza a correr el tiempo y se usa un intento. Si se acaba el tiempo, el examen se entrega solo.")}</p>
              <button className="btn">{t("Comenzar examen")}</button>
            </form>
          )}
        </div>
      )}

      {attempts.some((a) => a.submitted_at) && (
        <section>
          <h2 className="font-bold">{t("Tus intentos")}</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-600">
            {attempts.filter((a) => a.submitted_at).map((a) => (
              <li key={a.id}>{new Date(a.started_at).toLocaleString(DATE_LOCALE[lang])}: {a.score}% · {a.passed ? t("Aprobado") : t("No aprobado")}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
