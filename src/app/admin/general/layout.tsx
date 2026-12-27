import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";

export const metadata = { title: "Panel general" };

const TABS = [
  ["/admin/general", "Resumen"],
  ["/admin/general/trafico", "Tráfico"],
  ["/admin/general/errores", "Errores"],
  ["/admin/general/usuarios", "Usuarios"],
  ["/admin/general/cursos", "Cursos"],
  ["/admin/general/solicitudes", "Solicitudes"],
  ["/admin/empresas", "Empresas"],
] as const;

export default async function GeneralLayout({ children }: LayoutProps<"/admin/general">) {
  await requireSuperAdmin();
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <h1 className="mr-4 text-2xl font-bold">Panel general</h1>
        {TABS.map(([href, label]) => (
          <Link key={href} href={href} className="rounded-full bg-white px-3 py-1 text-sm font-semibold shadow-sm ring-1 ring-slate-200 hover:text-brand-700">
            {label}
          </Link>
        ))}
      </div>
      {children}
    </div>
  );
}
