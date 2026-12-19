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
    .select("id, title, summary, description, image_url")
    .eq("tenant_id", tenant.id)
    .eq("slug", slug)
    .maybeSingle();
  if (!course) notFound();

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
        <div className="whitespace-pre-line text-slate-700">{course.description}</div>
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
        </aside>
      </div>
    </div>
  );
}
