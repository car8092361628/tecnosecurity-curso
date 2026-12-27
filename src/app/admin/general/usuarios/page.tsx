import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { num } from "@/lib/admin-panel";

export const metadata = { title: "Usuarios" };

type UserRow = {
  user_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  is_super_admin: boolean;
  tenants: string | null;
  enrollments: number;
  certificates: number;
};

export default async function UsersPage({ searchParams }: PageProps<"/admin/general/usuarios">) {
  const { supabase } = await requireSuperAdmin();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const { data, error } = await supabase.rpc("admin_users", { p_search: q, p_limit: 300 });
  const users = (data ?? []) as UserRow[];

  return (
    <div className="space-y-4">
      <form className="flex gap-2" action="/admin/general/usuarios">
        <input name="q" defaultValue={q} placeholder="Buscar por correo o nombre" className="input max-w-sm" />
        <button className="btn">Buscar</button>
      </form>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error.message}</p>}
      <p className="text-sm text-slate-600">{num(users.length)} usuarios{users.length === 300 ? " (se muestran los 300 más recientes; usa la búsqueda)" : ""}.</p>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2">Nombre</th>
              <th className="px-4 py-2">Empresas</th>
              <th className="px-4 py-2">Registro</th>
              <th className="px-4 py-2">Último ingreso</th>
              <th className="px-4 py-2 text-right">Cursos</th>
              <th className="px-4 py-2 text-right">Certificados</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.user_id} className="border-t border-slate-100 align-top">
                <td className="px-4 py-2">
                  <p className="font-semibold">
                    {[u.first_name, u.last_name].filter(Boolean).join(" ") || "Sin nombre"}
                    {u.is_super_admin && <span className="ml-2 rounded bg-brand-100 px-1.5 py-0.5 text-xs text-brand-700">superadmin</span>}
                  </p>
                  <p className="text-slate-500">{u.email}</p>
                </td>
                <td className="px-4 py-2 text-slate-600">{u.tenants ?? "—"}</td>
                <td className="px-4 py-2 whitespace-nowrap"><LocalTime value={u.created_at} short /></td>
                <td className="px-4 py-2 whitespace-nowrap">{u.last_sign_in_at ? <LocalTime value={u.last_sign_in_at} short /> : "Nunca"}</td>
                <td className="px-4 py-2 text-right">{u.enrollments}</td>
                <td className="px-4 py-2 text-right">{u.certificates}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
