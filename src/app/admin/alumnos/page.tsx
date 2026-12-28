import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { assignableCourses, memberName, tenantMembers } from "@/lib/tenant-admin";
import { createGroup, deleteInvitation, enrollMember, importMembers } from "./actions";

export const metadata = { title: "Alumnos y grupos" };

type GroupRow = { id: string; name: string; group_members: { user_id: string }[]; group_courses: { count: number }[] };
type Invitation = { id: string; email: string; first_name: string; last_name: string; created_at: string; groups: { name: string } | null };

export default async function StudentsAdmin({ searchParams }: PageProps<"/admin/alumnos">) {
  const { supabase, tenant } = await requireAdmin();
  const sp = await searchParams;
  const [members, courses, { data: groupData }, { data: invitationData }] = await Promise.all([
    tenantMembers(supabase, tenant.id),
    assignableCourses(supabase, tenant.id),
    supabase.from("groups").select("id, name, group_members(user_id), group_courses(count)").eq("tenant_id", tenant.id).order("name"),
    supabase.from("invitations").select("id, email, first_name, last_name, created_at, groups(name)").eq("tenant_id", tenant.id).is("claimed_at", null).order("created_at", { ascending: false }),
  ]);
  const groups = (groupData ?? []) as unknown as GroupRow[];
  const invitations = (invitationData ?? []) as unknown as Invitation[];
  const groupsOf = new Map<string, string[]>();
  for (const g of groups) for (const m of g.group_members) groupsOf.set(m.user_id, [...(groupsOf.get(m.user_id) ?? []), g.name]);

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-bold">Alumnos y grupos</h1>
        <p className="mt-1 text-sm text-slate-600">
          Sube a tu equipo con un archivo, ordénalo en grupos y asigna cursos a cada grupo: todos sus integrantes quedan inscritos.
        </p>
        {sp.importados !== undefined && (
          <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">
            Listo: {String(sp.importados)} personas agregadas y {String(sp.invitados)} invitadas.
            {Number(sp.invitados) > 0 && " Quienes ya tienen cuenta verán la invitación en Mi cuenta y deben aceptarla; quienes no, entran al crear su cuenta con ese correo desde el sitio de tu empresa."}
          </p>
        )}
        {typeof sp.malos === "string" && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Estos correos no son válidos y se saltaron: {sp.malos}</p>}
        {sp.ok === "inscrito" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Alumno inscrito.</p>}
        {sp.ok === "1" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
        {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <form action={importMembers} className="card space-y-3">
          <h2 className="font-bold">Importar alumnos</h2>
          <p className="text-sm text-slate-600">
            Archivo CSV (desde Excel: Guardar como → CSV) con las columnas <b>correo, nombre, apellido, grupo</b>. El grupo es opcional y se crea solo.
          </p>
          <input className="block w-full text-sm" type="file" name="archivo" accept=".csv,text/csv,text/plain" />
          <details className="text-sm">
            <summary className="cursor-pointer font-semibold text-brand-700">O pégalo aquí</summary>
            <textarea className="input mt-2 font-mono text-xs" name="texto" rows={5} placeholder={"correo,nombre,apellido,grupo\nana@empresa.com,Ana,Rojas,Ventas"} />
          </details>
          <button className="btn w-full">Importar</button>
          <p className="text-xs text-slate-500">Quien ya tiene cuenta entra de inmediato. A los demás les llega el acceso cuando se registren en este sitio con ese correo.</p>
        </form>

        <div className="space-y-6">
          <form action={createGroup} className="card space-y-3">
            <h2 className="font-bold">Nuevo grupo</h2>
            <div className="flex gap-2">
              <input className="input" name="name" placeholder="Ej.: Turno mañana, Sucursal Norte" maxLength={80} required />
              <button className="btn-secondary whitespace-nowrap">Crear</button>
            </div>
          </form>
          <form action={enrollMember} className="card space-y-3">
            <h2 className="font-bold">Inscribir a una persona</h2>
            <select className="input" name="user_id" required defaultValue="">
              <option value="" disabled>Persona…</option>
              {members.map((m) => <option key={m.user_id} value={m.user_id}>{memberName(m)} ({m.email})</option>)}
            </select>
            <select className="input" name="course_id" required defaultValue="">
              <option value="" disabled>Curso…</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}{c.licensed ? " (catálogo)" : ""}</option>)}
            </select>
            <button className="btn-secondary w-full">Inscribir</button>
          </form>
        </div>
      </div>

      <section>
        <h2 className="text-xl font-bold">Grupos ({groups.length})</h2>
        {groups.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">Aún no hay grupos.</p>
        ) : (
          <ul className="mt-3 grid gap-3 md:grid-cols-3">
            {groups.map((g) => (
              <li key={g.id}>
                <Link href={`/admin/alumnos/grupos/${g.id}`} className="card block hover:border-brand-500">
                  <p className="font-bold">{g.name}</p>
                  <p className="text-sm text-slate-500">{g.group_members.length} personas · {g.group_courses[0]?.count ?? 0} cursos</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {invitations.length > 0 && (
        <section>
          <h2 className="text-xl font-bold">Invitaciones pendientes ({invitations.length})</h2>
          <p className="mt-1 text-sm text-slate-600">Pídeles que creen su cuenta en este sitio con el mismo correo.</p>
          <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span>
                  <b>{[i.first_name, i.last_name].filter(Boolean).join(" ") || i.email}</b> · {i.email}
                  {i.groups && <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs">{i.groups.name}</span>}
                </span>
                <form action={deleteInvitation}>
                  <input type="hidden" name="id" value={i.id} />
                  <button className="text-red-600" title="Quitar invitación">Quitar</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="text-xl font-bold">Personas ({members.length})</h2>
        <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-500">
              <tr><th className="px-4 py-2">Nombre</th><th className="px-4 py-2">Correo</th><th className="px-4 py-2">Grupos</th><th className="px-4 py-2">Rol</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((m) => (
                <tr key={m.user_id}>
                  <td className="px-4 py-2 font-medium">{memberName(m)}</td>
                  <td className="px-4 py-2 text-slate-600">{m.email}</td>
                  <td className="px-4 py-2">{(groupsOf.get(m.user_id) ?? []).join(", ") || <span className="text-slate-400">—</span>}</td>
                  <td className="px-4 py-2">{m.role === "admin" ? "Administrador" : m.role === "instructor" ? "Instructor" : "Alumno"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
