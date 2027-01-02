import { requireAdmin } from "@/lib/auth";
import { BrandingEditor } from "@/components/branding-editor";
import { removeMember, setMemberRole, updateBranding } from "./actions";

export const metadata = { title: "Mi empresa" };

type Member = { user_id: string; email: string; first_name: string | null; last_name: string | null; role: "admin" | "instructor" | "student" };

const ROLE_LABEL: Record<Member["role"], string> = { admin: "Administrador", instructor: "Instructor", student: "Alumno" };
const ROLE_HELP: Record<Member["role"], string> = {
  admin: "Gestiona la empresa: marca, cursos, personas, roles, informes y certificados. No ve las ventas ni los cupones.",
  instructor: "Crea y edita sus cursos de la empresa (tú los apruebas antes de publicarlos). No gestiona personas.",
  student: "Toma los cursos en los que está inscrito.",
};

function RoleSelect({ email, current }: { email: string; current: Member["role"] }) {
  return (
    <form action={setMemberRole} className="flex items-center gap-2">
      <input type="hidden" name="email" value={email} />
      <select name="role" defaultValue={current} className="input py-1 text-sm" aria-label="Rol">
        {(Object.keys(ROLE_LABEL) as Member["role"][]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select>
      <button className="btn-secondary py-1 text-sm">Cambiar</button>
    </form>
  );
}

export default async function TenantSettings({ searchParams }: PageProps<"/admin/empresa">) {
  const { supabase, tenant, user } = await requireAdmin();
  const sp = await searchParams;
  const { data } = await supabase.rpc("tenant_members", { p_tenant: tenant.id });
  const members = (data ?? []) as Member[];
  const team = members.filter((m) => m.role !== "student");
  const students = members.filter((m) => m.role === "student");
  const adminCount = members.filter((m) => m.role === "admin").length;
  const fullName = (m: Member) => [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email;

  return (
    <div className="space-y-10">
      {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <section>
        <h1 className="text-2xl font-bold">Marca de la empresa</h1>
        <p className="mt-1 text-sm text-slate-600">Así se ve tu sitio de cursos y tus certificados. Elige una paleta o tus propios colores y mira el resultado antes de guardar.</p>
        <form action={updateBranding} className="card mt-4 grid gap-4 md:grid-cols-2">
          <div><label className="label" htmlFor="name">Nombre</label><input className="input" id="name" name="name" defaultValue={tenant.name} required /></div>
          <div><label className="label" htmlFor="cert_prefix">Prefijo de los certificados</label><input className="input uppercase" id="cert_prefix" name="cert_prefix" defaultValue={tenant.cert_prefix} maxLength={5} /><p className="mt-1 text-xs text-slate-500">Ejemplo: {tenant.cert_prefix}-ABCD-1234. Solo afecta a los certificados nuevos.</p></div>
          <div className="md:col-span-2"><label className="label" htmlFor="hero_title">Título de la portada</label><input className="input" id="hero_title" name="hero_title" defaultValue={tenant.hero_title} /></div>
          <div className="md:col-span-2"><label className="label" htmlFor="hero_subtitle">Subtítulo de la portada</label><input className="input" id="hero_subtitle" name="hero_subtitle" defaultValue={tenant.hero_subtitle} /></div>
          <BrandingEditor tenantId={tenant.id} name={tenant.name} logoUrl={tenant.logo_url} colorFrom={tenant.color_from} colorTo={tenant.color_to} heroTitle={tenant.hero_title} />
          <div className="flex justify-end md:col-span-2"><button className="btn">Guardar marca</button></div>
        </form>
      </section>

      <section>
        <h2 className="text-xl font-bold">Equipo y roles</h2>
        <ul className="mt-2 space-y-1 text-sm text-slate-600">
          {(Object.keys(ROLE_LABEL) as Member["role"][]).map((r) => <li key={r}><strong>{ROLE_LABEL[r]}:</strong> {ROLE_HELP[r]}</li>)}
        </ul>
        <ul className="mt-4 space-y-2">
          {team.map((m) => (
            <li key={m.user_id} className="card flex flex-wrap items-center justify-between gap-3 py-4">
              <div>
                <p className="font-semibold">{fullName(m)} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal">{ROLE_LABEL[m.role]}</span></p>
                <p className="text-sm text-slate-500">{m.email}</p>
              </div>
              {m.user_id === user.id ? (
                <span className="text-xs text-slate-500">Eres tú</span>
              ) : m.role === "admin" && adminCount <= 1 ? (
                <span className="text-xs text-slate-500">Único administrador</span>
              ) : (
                <RoleSelect email={m.email} current={m.role} />
              )}
            </li>
          ))}
        </ul>
        <form action={setMemberRole} className="card mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1"><label className="label" htmlFor="new_email">Dar un rol por correo</label><input className="input" id="new_email" type="email" name="email" required placeholder="persona@empresa.com" /></div>
          <div>
            <label className="label" htmlFor="new_role">Rol</label>
            <select className="input" id="new_role" name="role" defaultValue="instructor">
              <option value="instructor">Instructor</option>
              <option value="admin">Administrador</option>
            </select>
          </div>
          <button className="btn">Asignar</button>
          <p className="w-full text-xs text-slate-500">La persona debe ser miembro de tu empresa: invítala primero desde Alumnos y, cuando acepte la invitación, asígnale el rol aquí.</p>
        </form>
      </section>

      {students.length > 0 && (
        <section>
          <h2 className="text-xl font-bold">Alumnos ({students.length})</h2>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3">Nombre</th><th className="p-3">Correo</th><th className="p-3">Rol</th><th className="p-3" /></tr></thead>
              <tbody>
                {students.map((m) => (
                  <tr key={m.user_id} className="border-t border-slate-100">
                    <td className="p-3">{[m.first_name, m.last_name].filter(Boolean).join(" ")}</td>
                    <td className="p-3">{m.email}</td>
                    <td className="p-3"><RoleSelect email={m.email} current={m.role} /></td>
                    <td className="p-3 text-right">
                      <form action={removeMember}>
                        <input type="hidden" name="user_id" value={m.user_id} />
                        <button className="text-xs text-red-600 hover:underline">Quitar de la empresa</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
