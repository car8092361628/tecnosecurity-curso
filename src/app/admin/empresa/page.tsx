import { requireAdmin } from "@/lib/auth";
import { removeMember, setMemberRole, updateBranding } from "./actions";

export const metadata = { title: "Mi empresa" };

type Member = { user_id: string; email: string; first_name: string | null; last_name: string | null; role: string };

export default async function TenantSettings({ searchParams }: PageProps<"/admin/empresa">) {
  const { supabase, tenant, user } = await requireAdmin();
  const sp = await searchParams;
  const { data } = await supabase.rpc("tenant_members", { p_tenant: tenant.id });
  const members = (data ?? []) as Member[];
  const admins = members.filter((m) => m.role === "admin");
  const students = members.length - admins.length;

  return (
    <div className="space-y-10">
      {sp.ok && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Cambios guardados.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <section>
        <h1 className="text-2xl font-bold">Marca de la empresa</h1>
        <p className="mt-1 text-sm text-slate-600">Así se ve tu sitio de cursos y tus certificados.</p>
        <form action={updateBranding} className="card mt-4 grid gap-4 md:grid-cols-2">
          <div><label className="label">Nombre</label><input className="input" name="name" defaultValue={tenant.name} required /></div>
          <div><label className="label">Logo (enlace a imagen PNG o JPG)</label><input className="input" name="logo_url" defaultValue={tenant.logo_url ?? ""} placeholder="https://..." /></div>
          <div className="md:col-span-2"><label className="label">Título de la portada</label><input className="input" name="hero_title" defaultValue={tenant.hero_title} /></div>
          <div className="md:col-span-2"><label className="label">Subtítulo de la portada</label><input className="input" name="hero_subtitle" defaultValue={tenant.hero_subtitle} /></div>
          <div className="flex gap-4">
            <div><label className="label">Color principal</label><input className="h-10 w-20 cursor-pointer rounded border border-slate-300" type="color" name="color_from" defaultValue={tenant.color_from} /></div>
            <div><label className="label">Color secundario</label><input className="h-10 w-20 cursor-pointer rounded border border-slate-300" type="color" name="color_to" defaultValue={tenant.color_to} /></div>
          </div>
          <div><label className="label">Prefijo de los certificados</label><input className="input uppercase" name="cert_prefix" defaultValue={tenant.cert_prefix} maxLength={5} /><p className="mt-1 text-xs text-slate-500">Ejemplo: {tenant.cert_prefix}-ABCD-1234. Solo afecta a los certificados nuevos.</p></div>
          <div className="md:col-span-2 flex justify-end"><button className="btn">Guardar marca</button></div>
        </form>
      </section>

      <section>
        <h2 className="text-xl font-bold">Administradores</h2>
        <p className="mt-1 text-sm text-slate-600">{students} alumnos inscritos. Los administradores pueden editar cursos, certificados y esta página.</p>
        <ul className="mt-4 space-y-2">
          {admins.map((m) => (
            <li key={m.user_id} className="card flex flex-wrap items-center justify-between gap-3 py-4">
              <div><p className="font-semibold">{[m.first_name, m.last_name].filter(Boolean).join(" ") || m.email}</p><p className="text-sm text-slate-500">{m.email}</p></div>
              {m.user_id !== user.id && (
                <form action={setMemberRole}>
                  <input type="hidden" name="email" value={m.email} />
                  <input type="hidden" name="role" value="student" />
                  <button className="text-sm text-red-600 hover:underline">Quitar administrador</button>
                </form>
              )}
            </li>
          ))}
        </ul>
        <form action={setMemberRole} className="card mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="role" value="admin" />
          <div className="flex-1"><label className="label">Agregar administrador por correo</label><input className="input" type="email" name="email" required placeholder="persona@empresa.com" /></div>
          <button className="btn">Agregar</button>
          <p className="w-full text-xs text-slate-500">La persona debe haberse registrado antes en este sitio.</p>
        </form>
      </section>

      {students > 0 && (
        <section>
          <h2 className="text-xl font-bold">Alumnos</h2>
          <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="p-3">Nombre</th><th className="p-3">Correo</th><th className="p-3" /></tr></thead>
              <tbody>
                {members.filter((m) => m.role !== "admin").map((m) => (
                  <tr key={m.user_id} className="border-t border-slate-100">
                    <td className="p-3">{[m.first_name, m.last_name].filter(Boolean).join(" ")}</td>
                    <td className="p-3">{m.email}</td>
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
