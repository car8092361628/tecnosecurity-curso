import { getT } from "@/i18n/server";
import { DATE_LOCALE } from "@/i18n/config";
import Link from "next/link";
import { RichText } from "@/components/rich-text";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { toEmbedUrl, youTubeId } from "@/lib/video";
import { YouTubeGuarded } from "@/components/youtube-guarded";
import { bunnyVideoId, signedBunnyEmbed } from "@/lib/bunny";
import { ProtectedPlayer } from "@/components/protected-player";
import { KIND_ICON, KIND_LABEL, orderCurriculum, type LessonKind, type SyllabusRow } from "@/lib/curriculum";
import { LocalTime } from "@/components/local-time";
import { tenantCourses } from "@/lib/tenant-courses";
import { courseText } from "@/lib/course-translations";
import { FileUpload } from "@/components/file-upload";
import { answerQuestion, askQuestion, deletePost, submitAssignment, toggleComplete } from "./actions";

type LessonFull = {
  id: string;
  title: string;
  position: number;
  section_id: string | null;
  video_url: string | null;
  content: string;
  kind: LessonKind;
  file_path: string | null;
  file_name: string | null;
  duration_minutes: number | null;
  is_preview: boolean;
  live_at: string | null;
  due_at: string | null;
};
type Submission = { body: string; file_path: string | null; file_name: string | null; submitted_at: string; grade: number | null; feedback: string; graded_at: string | null };
type Question = { id: string; user_id: string; body: string; author_name: string; created_at: string };
type Answer = { id: string; question_id: string; user_id: string; body: string; author_name: string; is_instructor: boolean; created_at: string };

const isVideoFile = (name: string | null) => !!name && /\.(mp4|webm)$/i.test(name);
const isAudioFile = (name: string | null) => !!name && /\.mp3$/i.test(name);

export default async function LessonPage({ params, searchParams }: PageProps<"/cursos/[slug]/[lessonId]">) {
  const { slug, lessonId } = await params;
  const { msg, tarea, progreso } = await searchParams;
  const { lang, t, tr } = await getT();
  const { supabase, user, tenant } = await requireUser(`/cursos/${slug}/${lessonId}`);

  const { ids } = await tenantCourses(supabase, tenant.id);
  const { data: course } = await supabase.from("courses").select("id, title, language, published, sequential").in("id", ids).eq("slug", slug).maybeSingle();
  if (!course) notFound();
  const [{ data: syllabus }, { data: sections }, { data: enrollment, error: enrollmentError }, { data: canEdit }, { data: lesson }] = await Promise.all([
    supabase.rpc("course_syllabus", { p_course: course.id }),
    supabase.from("sections").select("id, title, position").eq("course_id", course.id),
    supabase.rpc("is_enrolled", { p_course: course.id }),
    supabase.rpc("can_edit_course", { p_course: course.id }),
    // El contenido solo llega si la base lo permite: inscrito, vista previa o quien edita el curso.
    supabase
      .from("lessons")
      .select("id, title, position, section_id, video_url, content, kind, file_path, file_name, duration_minutes, is_preview, live_at, due_at")
      .eq("course_id", course.id)
      .eq("id", lessonId)
      .maybeSingle<LessonFull>(),
  ]);
  const { groups, flat: lessons } = orderCurriculum(sections ?? [], (syllabus ?? []) as SyllabusRow[]);
  const index = lessons.findIndex((l) => l.id === lessonId);
  if (index < 0) notFound();
  const enrolled = !enrollmentError && enrollment === true;
  if (!lesson || (!enrolled && !canEdit && !lesson.is_preview)) redirect(`/cursos/${slug}?msg=${encodeURIComponent(t("Necesitas una inscripción vigente para ver esta lección."))}`);
  const canSeeAll = enrolled || !!canEdit;
  // Textos en el idioma de la visita; donde falta la traducción queda el original.
  const text = await courseText(supabase, course, lang, lesson.id);
  course.title = text("course", course.id, "title", course.title);
  lesson.title = text("lesson", lesson.id, "title", lesson.title);
  lesson.content = text("content", lesson.id, "text", lesson.content);
  for (const l of lessons) l.title = text("lesson", l.id, "title", l.title);
  for (const { section } of groups) if (section) section.title = text("section", section.id, "title", section.title);

  const { data: progress } = await supabase.from("progress").select("lesson_id").eq("user_id", user.id).in("lesson_id", lessons.map((l) => l.id));
  const done = new Set((progress ?? []).map((p) => p.lesson_id));
  // Lecciones en orden: se abre hasta la primera que falta completar (quien edita el curso ve todo).
  const firstPending = lessons.findIndex((l) => !done.has(l.id));
  const unlocked = (i: number) => !course.sequential || !enrolled || !!canEdit || firstPending < 0 || i <= firstPending;
  const canOpen = (i: number) => (canSeeAll || lessons[i].is_preview) && unlocked(i);
  if (!unlocked(index)) {
    redirect(`/cursos/${slug}/${lessons[firstPending].id}?tarea=${encodeURIComponent(t("Este curso va en orden: primero completa esta lección."))}`);
  }
  const prevIndex = lessons.slice(0, index).map((_, i) => i).reverse().find((i) => canOpen(i));
  const prev = prevIndex === undefined ? undefined : lessons[prevIndex];
  const next = lessons.slice(index + 1).find((l) => canSeeAll || l.is_preview);

  const [fileUrl, { data: questions }, { data: submission }] = await Promise.all([
    lesson.file_path
      ? supabase.storage.from("course-files").createSignedUrl(lesson.file_path, 60 * 60).then((r) => r.data?.signedUrl ?? null)
      : Promise.resolve(null),
    canSeeAll
      ? supabase.from("lesson_questions").select("id, user_id, body, author_name, created_at").eq("lesson_id", lesson.id).order("created_at", { ascending: false }).limit(100).returns<Question[]>()
      : Promise.resolve({ data: [] as Question[] }),
    lesson.kind === "tarea"
      ? supabase.from("assignment_submissions").select("body, file_path, file_name, submitted_at, grade, feedback, graded_at").eq("lesson_id", lesson.id).eq("user_id", user.id).maybeSingle<Submission>()
      : Promise.resolve({ data: null as Submission | null }),
  ]);
  const submissionUrl = submission?.file_path
    ? (await supabase.storage.from("submissions").createSignedUrl(submission.file_path, 60 * 60)).data?.signedUrl ?? null
    : null;
  const { data: answers } = questions?.length
    ? await supabase.from("lesson_answers").select("id, question_id, user_id, body, author_name, is_instructor, created_at").in("question_id", questions.map((q) => q.id)).order("created_at").returns<Answer[]>()
    : { data: [] as Answer[] };
  const isDone = done.has(lesson.id);
  const bunnyId = bunnyVideoId(lesson.video_url);
  // El acceso ya se comprobó arriba: solo inscritos, quien edita o una vista previa reciben el enlace firmado.
  const protectedSrc = bunnyId ? signedBunnyEmbed(bunnyId, 2 * 60 * 60) : null;
  // YouTube se muestra con el reproductor "dificultado": el ID se pide aparte y no queda en la página.
  const isYouTube = !bunnyId && !!youTubeId(lesson.video_url);
  const embed = bunnyId || isYouTube ? null : toEmbedUrl(lesson.video_url);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[1fr_320px]">
      <div>
        <Link href={`/cursos/${slug}`} className="text-sm text-slate-500 hover:underline">← {course.title}</Link>
        <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-brand-700">
          {tr(KIND_LABEL[lesson.kind])}{lesson.duration_minutes ? ` · ${lesson.duration_minutes} min` : ""}{lesson.is_preview && !enrolled ? ` · ${t("Vista previa gratis")}` : ""}
        </p>
        <h1 className="mt-1 text-2xl font-bold">{lesson.title}</h1>
        {typeof progreso === "string" && <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{progreso}</p>}
        {typeof tarea === "string" && lesson.kind !== "tarea" && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{tarea}</p>}

        {lesson.kind === "en_vivo" && (
          <div className="card mt-4 border-brand-600/30 bg-brand-50">
            <p className="font-semibold">{t("● Clase en vivo")}</p>
            {lesson.live_at && <p className="mt-1 text-sm">{t("Fecha:")} <LocalTime value={lesson.live_at} /></p>}
            {lesson.video_url && !embed && !bunnyId && !isYouTube && <a className="btn mt-3" href={lesson.video_url} target="_blank" rel="noreferrer">{t("Entrar a la clase")}</a>}
          </div>
        )}
        {bunnyId && (protectedSrc ? (
          <ProtectedPlayer src={protectedSrc} title={lesson.title} watermark={user.email ?? user.id} />
        ) : (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t("El video protegido no está disponible ahora. Avisa al administrador.")}</p>
        ))}
        {isYouTube && <YouTubeGuarded lessonId={lesson.id} title={lesson.title} watermark={user.email ?? user.id} />}
        {embed ? (
          <div className="mt-4 aspect-video overflow-hidden rounded-2xl bg-black">
            <iframe src={embed} title={lesson.title} className="h-full w-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
          </div>
        ) : lesson.video_url && !bunnyId && !isYouTube && lesson.kind !== "en_vivo" ? (
          <a className="btn mt-4" href={lesson.video_url} target="_blank" rel="noreferrer">{t("Ver video")}</a>
        ) : null}
        {fileUrl && isVideoFile(lesson.file_name) && (
          <video className="mt-4 aspect-video w-full rounded-2xl bg-black" src={fileUrl} controls controlsList="nodownload" preload="metadata" />
        )}
        {fileUrl && isAudioFile(lesson.file_name) && <audio className="mt-4 w-full" src={fileUrl} controls preload="metadata" />}
        {lesson.content && <div className="card mt-6"><RichText text={lesson.content} /></div>}
        {fileUrl && (
          <a className="card mt-4 flex items-center gap-3 hover:border-brand-600" href={fileUrl} target="_blank" rel="noreferrer" download={lesson.file_name ?? undefined}>
            <span className="text-2xl" aria-hidden="true">⬇</span>
            <span><span className="block font-semibold">{lesson.file_name}</span><span className="text-sm text-slate-500">{t("Descargar material")}</span></span>
          </a>
        )}

        {lesson.kind === "tarea" && (
          <section id="tarea" className="card mt-6 space-y-4 border-brand-600/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">{t("✎ Tu entrega")}</h2>
              {lesson.due_at && (
                <p className={`text-sm ${new Date(lesson.due_at) < new Date() && !submission ? "font-semibold text-red-600" : "text-slate-600"}`}>
                  {t("Fecha límite:")} <LocalTime value={lesson.due_at} />
                </p>
              )}
            </div>
            {typeof tarea === "string" && <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700">{tarea}</p>}
            {canEdit && <p className="text-sm text-slate-600">{t("Ves esta tarea como editor del curso. Las entregas y las notas están en Calificaciones, en el panel del curso.")}</p>}
            {submission && (
              <div className="rounded-xl bg-slate-50 p-4 text-sm">
                <p className="text-slate-500">{t("Entregada el {date}", { date: new Date(submission.submitted_at).toLocaleString(DATE_LOCALE[lang], { dateStyle: "medium", timeStyle: "short" }) })}</p>
                {submission.body && <p className="mt-2 whitespace-pre-line text-slate-800">{submission.body}</p>}
                {submissionUrl && <a className="mt-2 inline-block font-semibold text-brand-700 hover:underline" href={submissionUrl} target="_blank" rel="noreferrer">📎 {submission.file_name}</a>}
                {submission.grade !== null ? (
                  <div className="mt-3 rounded-lg border border-brand-600/30 bg-white p-3">
                    <p className="font-bold">{t("Nota: {n} / 100", { n: submission.grade })}</p>
                    {submission.feedback && <p className="mt-1 whitespace-pre-line text-slate-700">{submission.feedback}</p>}
                  </div>
                ) : (
                  <p className="mt-3 text-slate-500">{t("Pendiente de calificar. Puedes cambiar tu entrega hasta que tenga nota.")}</p>
                )}
              </div>
            )}
            {enrolled && submission?.grade == null && (
              <form action={submitAssignment} className="space-y-3">
                <input type="hidden" name="lesson_id" value={lesson.id} />
                <input type="hidden" name="course_id" value={course.id} />
                <input type="hidden" name="slug" value={slug} />
                <textarea className="input" name="body" rows={5} maxLength={20000} defaultValue={submission?.body ?? ""} placeholder={t("Escribe tu respuesta (opcional si subes un archivo)")} />
                <FileUpload
                  courseId={course.id}
                  bucket="submissions"
                  folder={`${course.id}/${user.id}`}
                  currentPath={submission?.file_path ?? null}
                  currentName={submission?.file_name ?? null}
                  hint={t("PDF, imágenes, Office o ZIP. Máximo 50 MB.")}
                />
                <button className="btn">{submission ? t("Actualizar entrega") : t("Entregar tarea")}</button>
              </form>
            )}
          </section>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          {prev ? <Link className="btn-secondary" href={`/cursos/${slug}/${prev.id}`}>{t("← Anterior")}</Link> : <span />}
          {enrolled ? (
            <form action={toggleComplete}>
              <input type="hidden" name="lesson_id" value={lesson.id} />
              <input type="hidden" name="course_id" value={course.id} />
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="done" value={isDone ? "1" : "0"} />
              <input type="hidden" name="next_id" value={next?.id ?? ""} />
              <button className={isDone ? "btn-secondary" : "btn"}>
                {isDone ? t("Marcar como no vista") : next ? t("Marcar como vista y seguir →") : t("Marcar como vista")}
              </button>
            </form>
          ) : (
            canEdit ? (
              next && <Link className="btn-secondary" href={`/cursos/${slug}/${next.id}`}>{t("Siguiente lección →")}</Link>
            ) : (
              <Link className="btn" href={`/cursos/${slug}`}>{t("Ir al curso e inscribirme")}</Link>
            )
          )}
        </div>

        <section id="preguntas" className="mt-12">
          <h2 className="text-xl font-bold">{t("Preguntas y respuestas")}</h2>
          {msg && <p className="mt-2 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700">{String(msg)}</p>}
          {!canSeeAll ? (
            <p className="mt-2 text-sm text-slate-500">{t("Inscríbete en el curso para ver las preguntas y hacer las tuyas.")}</p>
          ) : (
            <>
              <form action={askQuestion} className="card mt-4 space-y-3">
                <input type="hidden" name="lesson_id" value={lesson.id} />
                <input type="hidden" name="course_id" value={course.id} />
                <input type="hidden" name="slug" value={slug} />
                <label className="label" htmlFor="q-body">{t("¿Tienes una duda sobre esta lección?")}</label>
                <textarea id="q-body" className="input" name="body" rows={3} minLength={3} maxLength={4000} required placeholder={t("Escribe tu pregunta. El instructor y otros alumnos pueden responderla.")} />
                <div className="flex justify-end"><button className="btn">{t("Publicar pregunta")}</button></div>
              </form>
              <ul className="mt-6 space-y-5">
                {(questions ?? []).map((q) => {
                  const replies = (answers ?? []).filter((a) => a.question_id === q.id);
                  return (
                    <li key={q.id} className="card">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm"><strong>{q.author_name || t("Alumno")}</strong> <span className="text-slate-400">· {new Date(q.created_at).toLocaleDateString(DATE_LOCALE[lang])}</span></p>
                        {(q.user_id === user.id || canEdit) && (
                          <form action={deletePost}>
                            <input type="hidden" name="type" value="question" /><input type="hidden" name="id" value={q.id} />
                            <input type="hidden" name="lesson_id" value={lesson.id} /><input type="hidden" name="slug" value={slug} />
                            <button className="text-xs text-red-600 hover:underline">{t("Borrar")}</button>
                          </form>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-line text-slate-800">{q.body}</p>
                      {replies.length > 0 && (
                        <ul className="mt-3 space-y-3 border-l-2 border-slate-100 pl-4">
                          {replies.map((a) => (
                            <li key={a.id}>
                              <div className="flex items-start justify-between gap-3">
                                <p className="text-sm">
                                  <strong>{a.author_name || t("Alumno")}</strong>
                                  {a.is_instructor && <span className="ml-2 rounded bg-brand-600 px-1.5 py-0.5 text-xs font-semibold text-white">{t("Instructor")}</span>}
                                  <span className="text-slate-400"> · {new Date(a.created_at).toLocaleDateString(DATE_LOCALE[lang])}</span>
                                </p>
                                {(a.user_id === user.id || canEdit) && (
                                  <form action={deletePost}>
                                    <input type="hidden" name="type" value="answer" /><input type="hidden" name="id" value={a.id} />
                                    <input type="hidden" name="lesson_id" value={lesson.id} /><input type="hidden" name="slug" value={slug} />
                                    <button className="text-xs text-red-600 hover:underline">{t("Borrar")}</button>
                                  </form>
                                )}
                              </div>
                              <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{a.body}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                      <details className="mt-3">
                        <summary className="cursor-pointer text-sm font-semibold text-brand-700">{t("Responder")}</summary>
                        <form action={answerQuestion} className="mt-2 space-y-2">
                          <input type="hidden" name="question_id" value={q.id} />
                          <input type="hidden" name="lesson_id" value={lesson.id} />
                          <input type="hidden" name="slug" value={slug} />
                          <textarea className="input" name="body" rows={2} maxLength={4000} required />
                          <button className="btn-secondary">{t("Enviar respuesta")}</button>
                        </form>
                      </details>
                    </li>
                  );
                })}
                {(questions ?? []).length === 0 && <li className="text-sm text-slate-500">{t("Todavía no hay preguntas en esta lección.")}</li>}
              </ul>
            </>
          )}
        </section>
      </div>

      <aside className="card h-fit lg:sticky lg:top-4">
        {enrolled && (
          <>
            <p className="text-sm text-slate-500">{t("Avance: {done} de {total}", { done: done.size, total: lessons.length })}</p>
            <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="bg-brand-gradient h-2 rounded-full" style={{ width: `${(done.size / lessons.length) * 100}%` }} /></div>
          </>
        )}
        <div className="mt-4 space-y-4 text-sm">
          {groups.map((g) => (
            <div key={g.section?.id ?? "none"}>
              {g.section && <p className="mb-1 font-semibold text-slate-700">{g.section.title}</p>}
              <ol className="space-y-1">
                {g.lessons.map((l) => {
                  const number = lessons.indexOf(l) + 1;
                  const open = canOpen(lessons.indexOf(l));
                  const label = (
                    <>
                      <span className={done.has(l.id) ? "text-brand-600" : "text-slate-400"}>{done.has(l.id) ? "✓" : `${number}.`}</span>
                      <span className="flex-1">{l.title}</span>
                      <span className="text-xs text-slate-400" aria-label={tr(KIND_LABEL[l.kind])}>{open ? KIND_ICON[l.kind] : "🔒"}</span>
                    </>
                  );
                  return (
                    <li key={l.id}>
                      {open ? (
                        <Link href={`/cursos/${slug}/${l.id}`} className={`flex gap-2 rounded px-2 py-1 ${l.id === lesson.id ? "bg-brand-50 font-semibold" : "hover:bg-slate-50"}`}>{label}</Link>
                      ) : (
                        <span className="flex gap-2 px-2 py-1 text-slate-400">{label}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
