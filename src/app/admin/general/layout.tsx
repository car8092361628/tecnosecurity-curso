import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";

export const metadata = { title: "Panel general" };

const TABS = [
  ["/admin/general", "Resumen"],
  ["/admin/general/trafico", "Tráfico"],
  ["/admin/general/errores", "Errores"],
  ["/admin/general/usuarios", "Usuarios"],
  ["/admin/general/cursos", "Cursos"],
  ["/admin/general/registros", "Registros"],
  ["/admin/general/denuncias", "Denuncias"],
  ["/admin/general/solicitudes", "Contactos"],
  ["/admin/general/auditoria", "Auditoría"],
  ["/admin/empresas", "Empresas"],
] as const;

export default async function GeneralLayout({ children }: LayoutProps<"/admin/general">) {
  const { supabase } = await requireSuperAdmin();
  // Si registro.sql o validaciones.sql aún no se ejecutaron, la consulta falla y simplemente no se muestra el número.
  const [{ count }, { count: reports }] = await Promise.all([
    supabase.from("applications").select("id", { count: "exact", head: true }).in("status", ["submitted", "in_review"]),
    supabase.from("content_reports").select("id", { count: "exact", head: true }).eq("status", "open"),
  ]);
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <h1 className="mr-4 text-2xl font-bold">Panel general</h1>
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} className="rounded-full bg-white px-3 py-1 text-sm font-semibold shadow-sm ring-1 ring-slate-200 hover:text-brand-700">
            {label}
            {href === "/admin/general/registros" && (count ?? 0) > 0 && <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs text-white">{count}</span>}
            {href === "/admin/general/denuncias" && (reports ?? 0) > 0 && <span className="ml-1 rounded-full bg-red-600 px-2 py-0.5 text-xs text-white">{reports}</span>}
          </Link>
        ))}
      </div>
      {children}
    </div>
  );
}
