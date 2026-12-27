import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { assignableCourses, memberName, tenantMembers } from "@/lib/tenant-admin";
import { addGroupCourse, addGroupMembers, deleteGroup, removeGroupCourse, removeGroupMember, renameGroup } from "../../actions";

export const metadata = { title: "Grupo" };

export default async function GroupPage({ params, searchParams }: PageProps<"/admin/alumnos/grupos/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const { supabase, tenant } = await requireAdmin();
  const { data: group } = await supabase.from("groups").select("id, name").eq("id", id).eq("tenant_id", tenant.id).maybeSingle();
  if (!group) notFound();

  const [members, courses, { data: memberRows }, { data: courseRows }] = await Promise.all([
    tenantMembers(supabase, tenant.id),
    assignableCourses(supabase, tenant.id),
    supabase.from("group_members").select("user_id").eq("group_id", id),
    supabase.from("group_courses").select("course_id").eq("group_id", id),
  ]);
  const inGroup = new Set((memberRows ?? []).map((r) => r.user_id as string));
  const groupCourseIds = new Set((courseRows ?? []).map((r) => r.course_id as string));
  const current = members.filter((m) => inGroup.has(m.user_id));
  const others = members.filter((m) => !inGroup.has(m.user_id));
  const assigned = courses.filter((c) => groupCourseIds.has(c.id));
  const toAssign = courses.filter((c) => !groupCourseIds.has(c.id));

  return (
    <div className="space-y-8">
      <div>
        <Link href="/admin/alumnos" className="text-sm font-semibold text-brand-700">← Alumnos y grupos</Link>
        <form action={renameGroup} className="mt-2 flex flex-wrap items-center gap-2">
          <input type="hidden" name="group_id" value={id} />
          <input className="input max-w-sm text-xl font-bold" name="name" defaultValue={group.name} maxLength={80} required aria-label="Nombre del grupo" />
          <button className="btn-secondary">Renombrar</button>
        </form>
        {sp.ok === "curso" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Curso asignado: todo el grupo quedó inscrito (menos quien no tenga cupo).</p>}
        {sp.ok === "1" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
        {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
      </div>

      <section className="card space-y-3">
        <h2 className="font-bold">Cursos del grupo ({assigned.length})</h2>
        <p className="text-sm text-slate-600">Quien está en el grupo, o entra después, queda inscrito en estos cursos. Quitar un curso no borra las inscripciones.</p>
        <ul className="divide-y divide-slate-100">
          {assigned.map((c) => (
            <li key={c.id} className="flex items-center justify-between py-2 text-sm">
              <span>{c.title}{c.licensed && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs">catálogo</span>}</span>
              <form action={removeGroupCourse}>
                <input type="hidden" name="group_id" value={id} />
                <input type="hidden" name="course_id" value={c.id} />
                <button className="text-red-600">Quitar</button>
              </form>
            </li>
          ))}
        </ul>
        {toAssign.length > 0 && (
          <form action={addGroupCourse} className="flex gap-2">
            <input type="hidden" name="group_id" value={id} />
            <select className="input" name="course_id" required defaultValue="">
              <option value="" disabled>Elegir curso…</option>
              {toAssign.map((c) => <option key={c.id} value={c.id}>{c.title}{c.licensed ? " (catálogo)" : ""}</option>)}
            </select>
            <button className="btn whitespace-nowrap">Asignar</button>
          </form>
        )}
      </section>

      <section className="card space-y-3">
        <h2 className="font-bold">Personas ({current.length})</h2>
        <ul className="divide-y divide-slate-100">
          {current.map((m) => (
            <li key={m.user_id} className="flex items-center justify-between py-2 text-sm">
              <span><b>{memberName(m)}</b> <span className="text-slate-500">· {m.email}</span></span>
              <form action={removeGroupMember}>
                <input type="hidden" name="group_id" value={id} />
                <input type="hidden" name="user_id" value={m.user_id} />
                <button className="text-red-600">Sacar</button>
              </form>
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <form action={addGroupMembers} className="space-y-2">
            <input type="hidden" name="group_id" value={id} />
            <select className="input" name="user_id" multiple size={Math.min(8, others.length)} required aria-label="Personas para agregar">
              {others.map((m) => <option key={m.user_id} value={m.user_id}>{memberName(m)} ({m.email})</option>)}
            </select>
            <p className="text-xs text-slate-500">Mantén Ctrl (o Cmd) para elegir varias.</p>
            <button className="btn-secondary">Agregar al grupo</button>
          </form>
        )}
      </section>

      <form action={deleteGroup}>
        <input type="hidden" name="group_id" value={id} />
        <button className="text-sm font-semibold text-red-600">Borrar grupo</button>
        <span className="ml-2 text-xs text-slate-500">Las personas y sus inscripciones se mantienen.</span>
      </form>
    </div>
  );
}
