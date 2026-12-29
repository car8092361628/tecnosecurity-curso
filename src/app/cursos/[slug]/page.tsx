import { getPayPalLocale, getT } from "@/i18n/server";
import type { MessageKey } from "@/i18n/packs/en";
import type { Metadata } from "next";
import { RichText } from "@/components/rich-text";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { Stars } from "@/components/stars";
import { toEmbedUrl } from "@/lib/video";
import { formatMinutes, KIND_ICON, KIND_LABEL, orderCurriculum, type SyllabusRow } from "@/lib/curriculum";
import { enroll, saveReview, deleteReview } from "./actions";
import { CourseCheckout } from "@/components/course-checkout";
import { AddToCart } from "@/components/add-to-cart";
import { formatPrice, isPayPalConfigured } from "@/lib/paypal";
import { TRANSFER, transferRequest, transferWhatsapp } from "@/lib/transfers";
import { DEFAULT_TENANT_SLUG } from "@/lib/tenant";
import { tenantCourses } from "@/lib/tenant-courses";

const LEVEL: Record<string, MessageKey> = { principiante: "Principiante", intermedio: "Intermedio", avanzado: "Avanzado", todos: "Todos los niveles" };
export async function generateMetadata({ params }: PageProps<"/cursos/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  if (!isSupabaseConfigured()) return {};
  const { supabase, tenant } = await getCurrentUser();
  const { ids } = await tenantCourses(supabase, tenant.id);
  const { data } = ids.length
    ? await supabase.from("courses").select("title, summary, image_url").in("id", ids).eq("slug", slug).eq("published", true).maybeSingle()
    : { data: null };
  const { t } = await getT();
  if (!data) return { title: t("Curso no encontrado") };
  const description = (data.summary || t("Curso {title} con certificado verificable.", { title: data.title })).slice(0, 160);
  return {
    title: data.title,
    description,
    alternates: { canonical: `/cursos/${slug}` },
    openGraph: { type: "website", title: data.title, description, images: data.image_url ? [data.image_url] : undefined },
  };
}

/** Datos de curso para Google (schema.org/Course). */
function courseJsonLd(course: { title: string; summary: string | null; image_url: string | null }, providerName: string, rating?: { avg: number | null; count: number }) {
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Course",
    name: course.title,
    description: course.summary || course.title,
    provider: { "@type": "Organization", name: providerName },
    inLanguage: "es",
  };
  if (course.image_url) data.image = course.image_url;
  if (rating?.count && rating.avg) data.aggregateRating = { "@type": "AggregateRating", ratingValue: Number(rating.avg), ratingCount: rating.count };
  // Escapa "<" para que el texto del curso no pueda cerrar la etiqueta script.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

const lines = (t: string | null) => (t ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

export default async function CoursePage({ params, searchParams }: PageProps<"/cursos/[slug]">) {
  const { slug } = await params;
  const { msg } = await searchParams;
  const { lang, t, tr } = await getT();
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const { supabase, user, tenant } = await getCurrentUser();
  const { ids } = await tenantCourses(supabase, tenant.id);

  const { data: course } = await supabase
    .from("courses")
    .select("id, tenant_id, title, summary, description, image_url, instructor_id, published, level, language, estimated_hours, what_you_learn, requirements, promo_video_url, price_cents, currency, categories(name, slug)")
    .in("id", ids)
    .eq("slug", slug)
    .maybeSingle();
  // El enlace a un curso interno de una empresa funciona después de entrar.
  if (!course && !user && tenant.slug !== DEFAULT_TENANT_SLUG) redirect(`/login?next=${encodeURIComponent(`/cursos/${slug}`)}`);
  if (!course) notFound();
  // Los cursos que la empresa tiene con licencia son gratis para sus miembros: el precio solo aplica en la empresa dueña.
  if (course.tenant_id !== tenant.id) course.price_cents = 0;

  const { data: instructor } = course.instructor_id
    ? await supabase
        .from("instructors")
        .select("slug, display_name, headline, photo_url, status")
        .eq("tenant_id", course.tenant_id)
        .eq("user_id", course.instructor_id)
        .eq("status", "approved")
        .maybeSingle()
    : { data: null };

  const [{ data: lessonRows }, { data: sectionRows }] = await Promise.all([
    supabase.rpc("course_syllabus", { p_course: course.id }),
    supabase.from("sections").select("id, title, position").eq("course_id", course.id),
  ]);
  const { groups, flat: lessons } = orderCurriculum(sectionRows ?? [], (lessonRows ?? []) as SyllabusRow[]);
  const totalMinutes = lessons.reduce((sum, l) => sum + (l.duration_minutes ?? 0), 0);

  let done = new Set<string>();
  if (user && lessons.length) {
    const { data: progress } = await supabase
      .from("progress")
      .select("lesson_id")
      .eq("user_id", user.id)
      .in("lesson_id", lessons.map((l) => l.id));
    done = new Set((progress ?? []).map((p) => p.lesson_id));
  }
  const total = lessons.length;
  const first = lessons[0];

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

  const [{ data: stats }, { data: reviews }, enrolledRes] = await Promise.all([
    supabase.rpc("course_stats", { p_tenant: tenant.id }),
    supabase.from("reviews").select("user_id, rating, comment, author_name, updated_at").eq("course_id", course.id).order("updated_at", { ascending: false }).limit(50),
    user
      ? supabase.rpc("is_enrolled", { p_course: course.id })
      : Promise.resolve({ data: false, error: null }),
  ]);
  const stat = ((stats ?? []) as { course_id: string; rating_avg: number | null; rating_count: number; students: number }[]).find((x) => x.course_id === course.id);
  const enrolled = !enrolledRes.error && enrolledRes.data === true;
  const myReview = user ? (reviews ?? []).find((r) => r.user_id === user.id) : undefined;
  const otherReviews = (reviews ?? []).filter((r) => r.user_id !== user?.id && r.comment);
  const learn = lines(course.what_you_learn);
  const reqs = lines(course.requirements);
  const promo = toEmbedUrl(course.promo_video_url);
  const category = Array.isArray(course.categories) ? course.categories[0] : course.categories;
  const facts = [
    LEVEL[course.level] ? t(LEVEL[course.level]) : null,
    course.estimated_hours ? t("{n} horas", { n: course.estimated_hours }) : null,
    total ? t("{n} lecciones", { n: total }) : null,
    totalMinutes ? t("{time} de contenido", { time: formatMinutes(totalMinutes) }) : null,
    course.language,
    stat?.students ? t(stat.students === 1 ? "{n} alumno" : "{n} alumnos", { n: stat.students }) : null,
  ].filter(Boolean);
  const startHref = first ? `/cursos/${slug}/${first.id}` : null;
  const paypalClientId = isPayPalConfigured() ? process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID! : null;

  // Pago por transferencia: solo si la empresa configuró su WhatsApp en Ventas.
  let transfer: { pending: ReturnType<typeof transferRequest> | null } | null = null;
  if (user && !enrolled && course.published && course.price_cents > 0) {
    const whatsapp = await transferWhatsapp(supabase, tenant.id);
    if (whatsapp) {
      const { data: open } = await supabase
        .from("payments")
        .select("provider_order_id, course_title, amount_cents, currency, list_price_cents")
        .eq("user_id", user.id)
        .eq("course_id", course.id)
        .eq("provider", TRANSFER)
        .eq("status", "pending")
        .maybeSingle();
      // Si el curso cambió de precio, se pide de nuevo.
      transfer = { pending: open && open.list_price_cents === course.price_cents ? transferRequest(whatsapp, open) : null };
    }
  }

  return (
    <div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: courseJsonLd(course, tenant.name, stat ? { avg: stat.rating_avg, count: stat.rating_count } : undefined) }} />
      <section className="bg-brand-gradient py-14 text-white">
        <div className="mx-auto max-w-4xl px-4">
          <div className="flex flex-wrap gap-2 text-sm text-white/80">
            <Link href="/cursos" className="hover:underline">{t("← Catálogo")}</Link>
            {category && <><span>/</span><Link href={`/cursos?categoria=${category.slug}`} className="hover:underline">{category.name}</Link></>}
          </div>
          <h1 className="mt-3 text-4xl font-extrabold">{course.title}</h1>
          <p className="mt-4 text-lg text-white/85">{course.summary}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-white/90">
            {stat?.rating_count ? <span className="rounded bg-white/95 px-2 py-0.5"><Stars value={Number(stat.rating_avg)} count={stat.rating_count} /></span> : null}
            {facts.length > 0 && <span>{facts.join(" · ")}</span>}
          </div>
          {!course.published && <p className="mt-4 inline-block rounded bg-amber-400 px-2 py-1 text-sm font-semibold text-amber-950">{t("Vista previa: este curso aún no está publicado")}</p>}
          {user && enrolled && total > 0 && (
            <p className="mt-4 text-sm text-white/90">{t("Tu avance: {done} de {total} lecciones", { done: done.size, total })}</p>
          )}
          <div className="mt-6">
            {!enrolled && course.published && !(user && course.price_cents > 0) && (
              <p className="mb-3 text-3xl font-extrabold">{formatPrice(course.price_cents, course.currency, lang)}</p>
            )}
            {!user ? (
              <Link href={`/login?next=/cursos/${slug}`} className="btn-light">
                {course.price_cents > 0 ? t("Inicia sesión para comprar") : t("Regístrate gratis para inscribirte")}
              </Link>
            ) : enrolled || !course.published ? (
              startHref && <Link href={startHref} className="btn-light">{done.size ? t("Continuar") : t("Empezar curso")}</Link>
            ) : course.price_cents > 0 ? (
              <CourseCheckout courseIds={[course.id]} clientId={paypalClientId} paypalLocale={await getPayPalLocale()} priceLabel={formatPrice(course.price_cents, course.currency, lang)} transfer={transfer} />
            ) : (
              <form action={enroll}>
                <input type="hidden" name="slug" value={slug} />
                <button className="btn-light">{t("Inscribirme gratis")}</button>
              </form>
            )}
          </div>
          {!enrolled && course.published && course.price_cents > 0 && <AddToCart courseId={course.id} />}
          {msg && <p className="mt-4 inline-block rounded bg-white/15 px-3 py-1 text-sm">{String(msg)}</p>}
        </div>
      </section>
      <div className="mx-auto grid max-w-4xl gap-8 px-4 py-12 md:grid-cols-[2fr_1fr]">
        <div>
          {promo && (
            <div className="mb-8 aspect-video overflow-hidden rounded-xl bg-black">
              <iframe src={promo} title={t("Video de presentación")} className="h-full w-full" allow="accelerometer; encrypted-media; picture-in-picture" allowFullScreen />
            </div>
          )}
          {learn.length > 0 && (
            <div className="card mb-8">
              <h2 className="text-xl font-bold">{t("Qué aprenderás")}</h2>
              <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                {learn.map((l, i) => <li key={i} className="flex gap-2"><span className="text-brand-600">✓</span>{l}</li>)}
              </ul>
            </div>
          )}
          <h2 className="text-xl font-bold">{t("Descripción")}</h2>
          <RichText text={course.description} className="mt-2" />
          {reqs.length > 0 && (
            <>
              <h2 className="mt-8 text-xl font-bold">{t("Requisitos")}</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">{reqs.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </>
          )}
          {instructor && (
            <Link href={`/instructores/${instructor.slug}`} className="card mt-8 flex items-center gap-4 hover:border-brand-400">
              {instructor.photo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={instructor.photo_url} alt="" className="h-14 w-14 rounded-full object-cover" />
              ) : (
                <span className="bg-brand-gradient flex h-14 w-14 items-center justify-center rounded-full text-xl font-bold text-white">{instructor.display_name.slice(0, 1).toUpperCase()}</span>
              )}
              <span>
                <span className="block text-xs font-semibold uppercase tracking-wide text-brand-700">{t("Instructor")}</span>
                <span className="block font-bold">{instructor.display_name}</span>
                {instructor.headline && <span className="block text-sm text-slate-500">{instructor.headline}</span>}
              </span>
            </Link>
          )}

          <section id="resenas" className="mt-10">
            <h2 className="text-xl font-bold">{t("Reseñas de alumnos")}</h2>
            {stat?.rating_count ? (
              <p className="mt-1"><Stars value={Number(stat.rating_avg)} count={stat.rating_count} size="text-base" /></p>
            ) : (
              <p className="mt-1 text-sm text-slate-500">{t("Todavía no hay reseñas.")}</p>
            )}
            {user && enrolled && course.published && (
              <form action={saveReview} className="card mt-4 space-y-3">
                <input type="hidden" name="slug" value={slug} />
                <p className="font-semibold">{myReview ? t("Tu reseña") : t("¿Qué te pareció el curso?")}</p>
                <div className="flex flex-row-reverse justify-end gap-1 text-2xl">
                  {[5, 4, 3, 2, 1].map((n) => (
                    <label key={n} className="cursor-pointer text-slate-300 has-checked:text-amber-500 [label:has(:checked)~&]:text-amber-500">
                      <input type="radio" name="rating" value={n} defaultChecked={myReview?.rating === n} className="sr-only" required />
                      <span aria-label={t("{n} estrellas", { n })}>★</span>
                    </label>
                  ))}
                </div>
                <textarea className="input" name="comment" rows={3} maxLength={2000} defaultValue={myReview?.comment ?? ""} placeholder={t("Cuenta qué aprendiste y a quién se lo recomendarías (opcional)")} />
                <div className="flex items-center gap-4">
                  <button className="btn">{myReview ? t("Actualizar reseña") : t("Publicar reseña")}</button>
                  {myReview && <button formAction={deleteReview} formNoValidate className="text-sm text-red-600 hover:underline">{t("Borrar mi reseña")}</button>}
                </div>
              </form>
            )}
            <ul className="mt-4 space-y-4">
              {otherReviews.map((r) => (
                <li key={r.user_id} className="border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    <span className="font-semibold">{r.author_name || t("Alumno")}</span>
                    <Stars value={r.rating} />
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{r.comment}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <aside className="card h-fit">
          <h2 className="font-bold">{t("Temario")}</h2>
          <div className="mt-3 space-y-4 text-sm">
            {groups.map((g) => (
              <div key={g.section?.id ?? "none"}>
                {g.section && (
                  <p className="mb-1 flex justify-between gap-2 font-semibold text-slate-700">
                    <span>{g.section.title}</span>
                    <span className="font-normal text-slate-400">{g.lessons.length}</span>
                  </p>
                )}
                <ol className="space-y-2">
                  {g.lessons.map((l) => {
                    const n = lessons.indexOf(l) + 1;
                    const open = user && (enrolled || !course.published || l.is_preview);
                    return (
                      <li key={l.id} className="flex gap-2">
                        <span className={done.has(l.id) ? "text-brand-600" : "text-slate-400"}>{done.has(l.id) ? "✓" : `${n}.`}</span>
                        <span className="flex-1">
                          {open ? <Link className="hover:underline" href={`/cursos/${slug}/${l.id}`}>{l.title}</Link> : <span>{l.title}</span>}
                          {l.is_preview && !enrolled && (
                            <Link href={user ? `/cursos/${slug}/${l.id}` : `/login?next=/cursos/${slug}/${l.id}`} className="ml-2 text-xs font-semibold text-brand-700 hover:underline">{t("Vista previa")}</Link>
                          )}
                        </span>
                        <span className="whitespace-nowrap text-xs text-slate-400" title={tr(KIND_LABEL[l.kind])}>
                          {l.duration_minutes ? `${l.duration_minutes} min ` : ""}{KIND_ICON[l.kind]}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
            {total === 0 && <p className="text-slate-500">{t("Lecciones próximamente.")}</p>}
          </div>
          {exam && (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <h3 className="font-bold">{t("Examen final y certificado")}</h3>
              <p className="mt-1 text-sm text-slate-500">
                {t(exam.max_attempts === 1 ? "{time} min · nota mínima {score}% · {n} intento" : "{time} min · nota mínima {score}% · {n} intentos", { time: exam.time_limit_minutes, score: exam.pass_score, n: exam.max_attempts })}
              </p>
              {!user ? (
                <p className="mt-2 text-sm text-slate-500">{t("Regístrate para rendirlo.")}</p>
              ) : examPassed ? (
                <Link className="btn mt-3 w-full justify-center" href="/mi-cuenta">{t("✓ Aprobado · ver certificado")}</Link>
              ) : !enrolled ? (
                <p className="mt-2 text-sm text-slate-500">{t("Necesitas una inscripción vigente para rendir el examen.")}</p>
              ) : examLocked ? (
                <p className="mt-2 text-sm text-slate-500">{t("🔒 Se habilita al terminar todas las lecciones.")}</p>
              ) : (
                <Link className="btn mt-3 w-full justify-center" href={`/cursos/${slug}/examen`}>
                  {attemptsUsed ? t("Ver examen ({n} intentos restantes)", { n: Math.max(0, exam.max_attempts - attemptsUsed) }) : t("Rendir examen")}
                </Link>
              )}
            </div>
          )}
        </aside>
      </div>
      <p className="mt-10 text-center text-xs text-slate-400">
        {t("¿Algo anda mal con este curso?")} <Link className="underline hover:text-slate-600" href={`/denunciar?tipo=curso&id=${course.id}`} rel="nofollow">{t("Denunciar")}</Link>
      </p>
    </div>
  );
}
