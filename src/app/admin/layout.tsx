import Link from "next/link";
import { requireAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const { tenant, profile } = await requireAdmin();
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <nav className="mb-8 flex flex-wrap items-center gap-4 border-b border-slate-200 pb-3 text-sm font-semibold">
        <span className="text-slate-500">{tenant.name}:</span>
        <Link href="/admin" className="hover:text-brand-700">Cursos</Link>
        <Link href="/admin/certificados" className="hover:text-brand-700">Certificados</Link>
        <Link href="/admin/empresa" className="hover:text-brand-700">Mi empresa</Link>
        {profile?.is_super_admin && <Link href="/admin/empresas" className="ml-auto hover:text-brand-700">Todas las empresas</Link>}
      </nav>
      {children}
    </div>
  );
}
