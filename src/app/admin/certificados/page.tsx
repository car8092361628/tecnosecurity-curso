import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { MODALITY_LABEL, certificateStatus, formatDate } from "@/lib/certificates";
import { issueCertificate, setRevoked } from "../actions";

export const metadata = { title: "Certificados" };

type Completion = { user_id: string; first_name: string; last_name: string; course_id: string; course_title: string };

export default async function AdminCertificates({ searchParams }: PageProps<"/admin/certificados">) {
  const { supabase, tenant } = await requireAdmin();
  const sp = await searchParams;

  const [{ data: courses }, { data: certificates }] = await Promise.all([
    supabase.from("courses").select("id, title").eq("tenant_id", tenant.id).order("title"),
    supabase.from("certificates").select("*").eq("tenant_id", tenant.id).order("created_at", { ascending: false }).limit(200),
  ]);
  const courseIds = (courses ?? []).map((c) => c.id);
  const { data: lessons } = courseIds.length
    ? await supabase.from("lessons").select("id, course_id").in("course_id", courseIds)
    : { data: [] as { id: string; course_id: string }[] };
  const lessonIds = (lessons ?? []).map((l) => l.id);
  const { data: progress } = lessonIds.length
    ? await supabase.from("progress").select("user_id, lesson_id").in("lesson_id", lessonIds)
    : { data: [] as { user_id: string; lesson_id: string }[] };
  const userIds = [...new Set((progress ?? []).map((p) => p.user_id))];
  const { data: profiles } = userIds.length
    ? await supabase.from("profiles").select("id, first_name, last_name").in("id", userIds)
    : { data: [] as { id: string; first_name: string; last_name: string }[] };

  // Alumnos que vieron todas las lecciones de un curso y aún no tienen certificado
  const lessonCourse = new Map((lessons ?? []).map((l) => [l.id, l.course_id]));
  const lessonsPerCourse = new Map<string, number>();
  for (const l of lessons ?? []) lessonsPerCourse.set(l.course_id, (lessonsPerCourse.get(l.course_id) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const p of progress ?? []) {
    const courseId = lessonCourse.get(p.lesson_id);
    if (courseId) seen.set(`${p.user_id}|${courseId}`, (seen.get(`${p.user_id}|${courseId}`) ?? 0) + 1);
  }
  const certified = new Set((certificates ?? []).map((c) => `${c.user_id}|${c.course_id}`));
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));
  const courseById = new Map((courses ?? []).map((c) => [c.id, c.title]));
  const completions: Completion[] = [];
  for (const [key, count] of seen) {
    const [userId, courseId] = key.split("|");
    if (count >= (lessonsPerCourse.get(courseId) ?? Infinity) && !certified.has(key)) {
      const p = profileById.get(userId);
      completions.push({ user_id: userId, first_name: p?.first_name ?? "", last_name: p?.last_name ?? "", course_id: courseId, course_title: courseById.get(courseId) ?? "" });
    }
  }

  return (
    <div className="space-y-10">
      {typeof sp.issued === "string" && (
        <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">
          Certificado emitido con el código <strong>{sp.issued}</strong>. <Link className="underline" href={`/verificar/${sp.issued}`}>Ver verificación</Link>
        </p>
      )}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      {completions.length > 0 && (
        <section>
          <h2 className="text-xl font-bold">Alumnos que terminaron un curso</h2>
          <ul className="mt-4 space-y-3">
            {completions.map((c) => (
              <li key={`${c.user_id}-${c.course_id}`} className="card">
                <form action={issueCertificate} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="user_id" value={c.user_id} />
                  <input type="hidden" name="course_id" value={c.course_id} />
                  <input type="hidden" name="first_name" value={c.first_name} />
                  <input type="hidden" name="last_name" value={c.last_name} />
                  <div className="flex-1"><p className="font-bold">{c.first_name} {c.last_name}</p><p className="text-sm text-slate-500">{c.course_title}</p></div>
                  <select name="modality" className="input w-auto" defaultValue="teorico-practico">
                    <option value="teorico-practico">Teórico-práctico</option>
                    <option value="teorico">Teórico</option>
                  </select>
                  <input className="input w-28" name="hours" type="number" min={1} placeholder="Horas" />
                  <button className="btn">Emitir certificado</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="text-xl font-bold">Emitir certificado manualmente</h2>
        <form action={issueCertificate} className="card mt-4 grid gap-3 md:grid-cols-3">
          <div><label className="label">Nombre</label><input className="input" name="first_name" required /></div>
          <div><label className="label">Apellidos</label><input className="input" name="last_name" required /></div>
          <div><label className="label">Curso</label>
            <select className="input" name="course_id" required>
              {(courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </div>
          <div><label className="label">Modalidad</label>
            <select className="input" name="modality" defaultValue="teorico-practico">
              <option value="teorico-practico">Teórico-práctico</option>
              <option value="teorico">Teórico</option>
            </select>
          </div>
          <div><label className="label">Horas</label><input className="input" name="hours" type="number" min={1} /></div>
          <div><label className="label">Fecha de emisión</label><input className="input" name="issued_at" type="date" /></div>
          <div className="md:col-span-3 flex justify-end"><button className="btn" disabled={!courses?.length}>Emitir</button></div>
        </form>
      </section>

      <section>
        <h2 className="text-xl font-bold">Certificados emitidos</h2>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3">Código</th><th className="p-3">Alumno</th><th className="p-3">Curso</th><th className="p-3">Modalidad</th><th className="p-3">Vence</th><th className="p-3">Estado</th><th className="p-3" /></tr></thead>
            <tbody>
              {(certificates ?? []).map((c) => (
                <tr key={c.code} className="border-t border-slate-100">
                  <td className="p-3 font-mono"><Link className="hover:underline" href={`/verificar/${c.code}`}>{c.code}</Link></td>
                  <td className="p-3">{c.first_name} {c.last_name}</td>
                  <td className="p-3">{c.course_title}</td>
                  <td className="p-3">{MODALITY_LABEL[c.modality]}</td>
                  <td className="p-3">{formatDate(c.expires_at)}</td>
                  <td className="p-3 capitalize">{certificateStatus(c)}</td>
                  <td className="p-3">
                    <form action={setRevoked}>
                      <input type="hidden" name="code" value={c.code} />
                      <input type="hidden" name="revoked" value={c.revoked ? "0" : "1"} />
                      <button className="text-xs text-red-600 hover:underline">{c.revoked ? "Restaurar" : "Revocar"}</button>
                    </form>
                  </td>
                </tr>
              ))}
              {!certificates?.length && <tr><td colSpan={7} className="p-6 text-center text-slate-500">Aún no hay certificados.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
