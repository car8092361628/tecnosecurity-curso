import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { reviewCourse, reviewInstructor } from "./actions";

export const metadata = { title: "Revisión" };

export default async function ReviewPage({ searchParams }: PageProps<"/admin/revision">) {
  const sp = await searchParams;
  const { supabase, tenant } = await requireAdmin();
  const [{ data: pending }, { data: courses }, { data: approved }] = await Promise.all([
    supabase.from("instructors").select("user_id, slug, display_name, headline, specialty, bio, website, created_at").eq("tenant_id", tenant.id).eq("status", "pending").order("created_at"),
    supabase.from("courses").select("id, title, slug, summary, instructor_id, published, lessons(count)").eq("tenant_id", tenant.id).eq("review_status", "review").order("created_at"),
    supabase.from("instructors").select("user_id, slug, display_name, status").eq("tenant_id", tenant.id).neq("status", "pending").order("display_name"),
  ]);
  const nameOf = new Map((approved ?? []).map((i) => [i.user_id, i.display_name]));

  return (
    <div className="space-y-10">
      {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Listo, decisión guardada.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <section>
        <h1 className="text-2xl font-bold">Cursos por revisar ({courses?.length ?? 0})</h1>
        <div className="mt-4 space-y-4">
          {(courses ?? []).map((c) => (
            <div key={c.id} className="card space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-bold">{c.title}</h2>
                  <p className="text-sm text-slate-500">
                    {nameOf.get(c.instructor_id ?? "") ?? "Instructor"} · {(c.lessons as unknown as { count: number }[])[0]?.count ?? 0} lecciones
                  </p>
                  {c.published && <p className="mt-1 text-sm text-amber-800">Ya estaba publicado y el instructor lo cambió. No se ofrece a nuevos alumnos hasta que lo apruebes.</p>}
                  {c.summary && <p className="mt-1 text-sm text-slate-600">{c.summary}</p>}
                </div>
                <Link className="btn-secondary text-sm" href={`/admin/cursos/${c.id}`}>Revisar contenido</Link>
              </div>
              <form action={reviewCourse} className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <input type="hidden" name="course_id" value={c.id} />
                <div><label className="label">Comentarios (obligatorio para devolver)</label><input className="input" name="note" placeholder="Qué debe corregir" /></div>
                <button className="btn" name="decision" value="approve">Aprobar y publicar</button>
                <button className="btn-secondary" name="decision" value="return">Devolver</button>
              </form>
            </div>
          ))}
          {!courses?.length && <p className="text-slate-500">No hay cursos esperando revisión.</p>}
        </div>
      </section>

      <section>
        <h2 className="text-2xl font-bold">Solicitudes de instructor ({pending?.length ?? 0})</h2>
        <div className="mt-4 space-y-4">
          {(pending ?? []).map((i) => (
            <div key={i.user_id} className="card space-y-3">
              <div>
                <h3 className="font-bold">{i.display_name}</h3>
                {i.headline && <p className="text-sm text-slate-600">{i.headline}</p>}
                {i.specialty && <p className="text-sm text-slate-500">Quiere enseñar: {i.specialty}</p>}
                <p className="mt-2 whitespace-pre-line text-sm text-slate-700">{i.bio}</p>
                {i.website && <a className="mt-1 inline-block text-sm text-brand-700 hover:underline" href={i.website} target="_blank" rel="noopener noreferrer nofollow">{i.website}</a>}
              </div>
              <form action={reviewInstructor} className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <input type="hidden" name="user_id" value={i.user_id} />
                <div><label className="label">Motivo (obligatorio para rechazar)</label><input className="input" name="note" /></div>
                <button className="btn" name="decision" value="approve">Aprobar</button>
                <button className="btn-secondary" name="decision" value="reject">Rechazar</button>
              </form>
            </div>
          ))}
          {!pending?.length && <p className="text-slate-500">No hay solicitudes pendientes.</p>}
        </div>
      </section>

      {!!approved?.length && (
        <section>
          <h2 className="text-xl font-bold">Instructores</h2>
          <ul className="mt-3 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white text-sm">
            {approved.map((i) => (
              <li key={i.user_id} className="flex items-center justify-between p-3">
                <Link className="font-semibold hover:underline" href={`/instructores/${i.slug}`}>{i.display_name}</Link>
                <span className={i.status === "approved" ? "text-brand-700" : "text-slate-500"}>{i.status === "approved" ? "Aprobado" : "Rechazado"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
