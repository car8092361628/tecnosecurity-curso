import Link from "next/link";
import { getT } from "@/i18n/server";
import { getCurrentUser } from "@/lib/auth";
import { DEFAULT_TENANT_SLUG } from "@/lib/tenant";

/** Aviso cuando no hay cursos que mostrar. Los de una empresa solo los ven sus miembros: a un visitante se le pide entrar. */
export async function EmptyCatalog({ next, children }: { next: string; children: React.ReactNode }) {
  const { t } = await getT();
  const { tenant, user } = await getCurrentUser();
  if (user || tenant.slug === DEFAULT_TENANT_SLUG) return <p className="mt-4 text-slate-600">{children}</p>;
  return (
    <p className="mt-4 text-slate-600">
      {t("Los cursos de esta empresa son solo para sus miembros.")} <Link className="text-brand-700 hover:underline" href={`/login?next=${encodeURIComponent(next)}`}>{t("Entra a tu cuenta")}</Link>
    </p>
  );
}
