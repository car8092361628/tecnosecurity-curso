import Link from "next/link";
import { requireAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireAdmin();
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <nav className="mb-8 flex gap-4 border-b border-slate-200 pb-3 text-sm font-semibold">
        <Link href="/admin" className="hover:text-brand-700">Cursos</Link>
        <Link href="/admin/certificados" className="hover:text-brand-700">Certificados</Link>
      </nav>
      {children}
    </div>
  );
}
