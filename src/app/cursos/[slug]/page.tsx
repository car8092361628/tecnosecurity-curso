import Link from "next/link";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";

export default async function CoursePage({ params }: PageProps<"/cursos/[slug]">) {
  const { slug } = await params;
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const { supabase, user, tenant } = await getCurrentUser();

  const { data: course } = await supabase
    .from("courses")
    .select("id, title, summary, description, image_url, instructor_id")
    .eq("tenant_id", tenant.id)
    .eq("slug", slug)
    .maybeSingle();
  if (!course) notFound();

  const { data: instructor } = course.instructor_id
    ? await supabase
        .from("instructors")
        .select("slug, display_name, headline, photo_url, status")
        .eq("tenant_id", tenant.id)
        .eq("user_id", course.instructor_id)
        .eq("status", "approved")
        .maybeSingle()
    : { data: null };

  const { data: lessons } = await supabase
    .from("lessons")
    .select("id, title, position")
    .eq("course_id", course.id)
    .order("position");

  let done = new Set<string>();
  if (user && lessons?.length) {
    const { data: progress } = await supabase
      .from("progress")
      .select("lesson_id")
      .in("lesson_id", lessons.map((l) => l.id));
    done = new Set((progress ?? []).map((p) => p.lesson_id));
  }
  const total = lessons?.length ?? 0;
  const first = lessons?.[0];

  const { data: exam } = await supabase
    .from("exams")
    .select("id, max_attempts, pass_score, time_limit_minutes, requires_lessons")
    .eq("course_id", course.id)
    .eq("published", true)
    .maybeSingle();
  let attemptsUsed = 0;
  let examPassed = false;
  if (exam && user) {
    const { data: attempts } = await supabase.from("exam_attempts").select("passed").eq("exam_id", exam.id).eq("user_id", user.id);
    attemptsUsed = attempts?.length ?? 0;
    examPassed = (attempts ?? []).some((a) => a.passed);
  }
  const examLocked = !!exam?.requires_lessons && done.size < total;

  return (
    <div>
      <section className="bg-brand-gradient py-14 text-white">
        <div className="mx-auto max-w-4xl px-4">
          <Link href="/#cursos" className="text-sm text-white/80 hover:underline">← Todos los cursos</Link>
          <h1 className="mt-3 text-4xl font-extrabold">{course.title}</h1>
          <p className="mt-4 text-lg text-white/85">{course.summary}</p>
          {user && total > 0 && (
            <p className="mt-4 text-sm text-white/90">Tu avance: {done.size} de {total} lecciones</p>
          )}
          {first && (
            <Link href={user ? `/cursos/${slug}/${first.id}` : `/login?next=/cursos/${slug}/${first.id}`} className="btn-light mt-6">
              {user ? (done.size ? "Continuar" : "Empezar curso") : "Regístrate para empezar"}
            </Link>
          )}
        </div>
      </section>
      <div className="mx-auto grid max-w-4xl gap-8 px-4 py-12 md:grid-cols-[2fr_1fr]">
        <div>
          <div className="whitespace-pre-line text-slate-700">{course.description}</div>
          {instructor && (
            <Link href={`/instructores/${instructor.slug}`} className="card mt-8 flex items-center gap-4 hover:border-brand-400">
              {instructor.photo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={instructor.photo_url} alt="" className="h-14 w-14 rounded-full object-cover" />
              ) : (
                <span className="bg-brand-gradient flex h-14 w-14 items-center justify-center rounded-full text-xl font-bold text-white">{instructor.display_name.slice(0, 1).toUpperCase()}</span>
              )}
              <span>
                <span className="block text-xs font-semibold uppercase tracking-wide text-brand-700">Instructor</span>
                <span className="block font-bold">{instructor.display_name}</span>
                {instructor.headline && <span className="block text-sm text-slate-500">{instructor.headline}</span>}
              </span>
            </Link>
          )}
        </div>
        <aside className="card h-fit">
          <h2 className="font-bold">Temario</h2>
          <ol className="mt-3 space-y-2 text-sm">
            {(lessons ?? []).map((l, i) => (
              <li key={l.id} className="flex gap-2">
                <span className={done.has(l.id) ? "text-brand-600" : "text-slate-400"}>{done.has(l.id) ? "✓" : `${i + 1}.`}</span>
                {user ? <Link className="hover:underline" href={`/cursos/${slug}/${l.id}`}>{l.title}</Link> : <span>{l.title}</span>}
              </li>
            ))}
            {total === 0 && <li className="text-slate-500">Lecciones próximamente.</li>}
          </ol>
          {exam && (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h3 className="font-bold">Examen final y certificado</h3>
              <p className="mt-1 text-sm text-slate-500">
                {exam.time_limit_minutes} min · nota mínima {exam.pass_score}% · {exam.max_attempts} {exam.max_attempts === 1 ? "intento" : "intentos"}
              </p>
              {!user ? (
                <p className="mt-2 text-sm text-slate-500">Regístrate para rendirlo.</p>
              ) : examPassed ? (
                <Link className="btn mt-3 w-full justify-center" href="/mi-cuenta">✓ Aprobado · ver certificado</Link>
              ) : examLocked ? (
                <p className="mt-2 text-sm text-slate-500">🔒 Se habilita al terminar todas las lecciones.</p>
              ) : (
                <Link className="btn mt-3 w-full justify-center" href={`/cursos/${slug}/examen`}>
                  {attemptsUsed ? `Ver examen (${Math.max(0, exam.max_attempts - attemptsUsed)} intentos restantes)` : "Rendir examen"}
                </Link>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
