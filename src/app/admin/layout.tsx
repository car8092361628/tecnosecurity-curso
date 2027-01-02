import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { TRANSFER } from "@/lib/transfers";
import { OnboardingBanner } from "@/components/onboarding-banner";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const { supabase, tenant, profile, user } = await requireAdmin();
  const [{ count: pendingInstructors }, { count: pendingCourses }, { count: transfers }] = await Promise.all([
    supabase.from("instructors").select("user_id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("status", "pending"),
    supabase.from("courses").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("review_status", "review"),
    supabase.from("payments").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("provider", TRANSFER).eq("status", "pending"),
  ]);
  const pending = (pendingInstructors ?? 0) + (pendingCourses ?? 0);
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <nav className="mb-8 flex flex-wrap items-center gap-4 border-b border-slate-200 pb-3 text-sm font-semibold">
        <span className="text-slate-500">{tenant.name}:</span>
        <Link href="/admin" className="hover:text-brand-700">Cursos</Link>
        <Link href="/admin/revision" className="hover:text-brand-700">
          Revisión{pending > 0 && <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs text-white">{pending}</span>}
        </Link>
        <Link href="/admin/alumnos" className="hover:text-brand-700">Alumnos</Link>
        <Link href="/admin/reportes" className="hover:text-brand-700">Informes</Link>
        <Link href="/admin/categorias" className="hover:text-brand-700">Categorías</Link>
        {/* El dinero llega a la cuenta de la plataforma: ventas y cupones son solo del dueño. */}
        {profile?.is_super_admin && (
          <>
            <Link href="/admin/ventas" className="hover:text-brand-700">
              Ventas{(transfers ?? 0) > 0 && <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs text-white">{transfers}</span>}
            </Link>
            <Link href="/admin/cupones" className="hover:text-brand-700">Cupones</Link>
          </>
        )}
        <Link href="/admin/certificados" className="hover:text-brand-700">Certificados</Link>
        <Link href="/admin/empresa" className="hover:text-brand-700">Mi empresa</Link>
        {profile?.is_super_admin && (
          <>
            <Link href="/admin/general" className="ml-auto hover:text-brand-700">Panel general</Link>
            <Link href="/admin/empresas" className="hover:text-brand-700">Todas las empresas</Link>
          </>
        )}
      </nav>
      <OnboardingBanner supabase={supabase} userId={user.id} kind="company" slug={tenant.slug} />
      {children}
    </div>
  );
}
