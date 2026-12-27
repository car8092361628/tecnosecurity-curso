import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { toEmbedUrl } from "@/lib/video";
import { toggleComplete } from "./actions";

export default async function LessonPage({ params }: PageProps<"/cursos/[slug]/[lessonId]">) {
  const { slug, lessonId } = await params;
  const { supabase, user, tenant } = await requireUser(`/cursos/${slug}/${lessonId}`);

  const { data: course } = await supabase.from("courses").select("id, title").eq("tenant_id", tenant.id).eq("slug", slug).maybeSingle();
  if (!course) notFound();
  const { data: lessons } = await supabase
    .from("lessons")
    .select("id, title, position, video_url, content")
    .eq("course_id", course.id)
    .order("position");
  const index = (lessons ?? []).findIndex((l) => l.id === lessonId);
  if (!lessons || index < 0) notFound();
  const lesson = lessons[index];
  const prev = lessons[index - 1];
  const next = lessons[index + 1];

  const { data: progress } = await supabase
    .from("progress")
    .select("lesson_id")
    .eq("user_id", user.id)
    .in("lesson_id", lessons.map((l) => l.id));
  const done = new Set((progress ?? []).map((p) => p.lesson_id));
  const isDone = done.has(lesson.id);
  const embed = toEmbedUrl(lesson.video_url);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:grid-cols-[1fr_300px]">
      <div>
        <Link href={`/cursos/${slug}`} className="text-sm text-slate-500 hover:underline">← {course.title}</Link>
        <h1 className="mt-2 text-2xl font-bold">{lesson.title}</h1>
        {embed ? (
          <div className="mt-4 aspect-video overflow-hidden rounded-2xl bg-black">
            <iframe src={embed} title={lesson.title} className="h-full w-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
          </div>
        ) : lesson.video_url ? (
          <a className="btn mt-4" href={lesson.video_url} target="_blank" rel="noreferrer">Ver video</a>
        ) : null}
        {lesson.content && <div className="card mt-6 whitespace-pre-line text-slate-700">{lesson.content}</div>}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          {prev ? <Link className="btn-secondary" href={`/cursos/${slug}/${prev.id}`}>← Anterior</Link> : <span />}
          <form action={toggleComplete}>
            <input type="hidden" name="lesson_id" value={lesson.id} />
            <input type="hidden" name="course_id" value={course.id} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="done" value={isDone ? "1" : "0"} />
            <input type="hidden" name="next_id" value={next?.id ?? ""} />
            <button className={isDone ? "btn-secondary" : "btn"}>
              {isDone ? "Marcar como no vista" : next ? "Marcar como vista y seguir →" : "Marcar como vista"}
            </button>
          </form>
        </div>
      </div>
      <aside className="card h-fit">
        <p className="text-sm text-slate-500">Avance: {done.size} de {lessons.length}</p>
        <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="bg-brand-gradient h-2 rounded-full" style={{ width: `${(done.size / lessons.length) * 100}%` }} /></div>
        <ol className="mt-4 space-y-2 text-sm">
          {lessons.map((l, i) => (
            <li key={l.id}>
              <Link href={`/cursos/${slug}/${l.id}`} className={`flex gap-2 rounded px-2 py-1 ${l.id === lesson.id ? "bg-brand-50 font-semibold" : "hover:bg-slate-50"}`}>
                <span className={done.has(l.id) ? "text-brand-600" : "text-slate-400"}>{done.has(l.id) ? "✓" : `${i + 1}.`}</span>
                {l.title}
              </Link>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
