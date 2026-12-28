import { getT } from "@/i18n/server";
import Link from "next/link";
import { getCurrentUser, getMyInstructor } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { signOut } from "@/app/login/actions";
import { LanguageSwitcher } from "@/components/language-switcher";
import { MobileMenu } from "@/components/mobile-menu";
import { GuidedTour } from "@/components/guided-tour";

export async function Header() {
  const { t } = await getT();
  const ctx = isSupabaseConfigured() ? await getCurrentUser() : null;
  const instructor = ctx?.user ? await getMyInstructor() : null;
  const tenant = ctx?.tenant;
  const name = tenant?.name ?? "TecnoSecurity";
  const logo = tenant ? tenant.logo_url : "/logo.png";

  const links = (
    <>
      <Link href="/cursos" data-tour="cursos" className="hover:text-brand-600">{t("Cursos")}</Link>
      <Link href="/verificar" data-tour="verificar" className="hover:text-brand-600">{t("Verificar")}</Link>
      {instructor?.status === "approved" ? (
        <Link href="/instructor" data-tour="instructor" className="hover:text-brand-600">{t("Instructor")}</Link>
      ) : (
        <Link href="/ensenar" className="hover:text-brand-600">{t("Enseñar")}</Link>
      )}
      <Link href="/ayuda" data-tour="ayuda" className="hover:text-brand-600">{t("Ayuda")}</Link>
      {ctx?.isTenantAdmin && <Link href="/admin" data-tour="admin" className="hover:text-brand-600">{t("Administrar")}</Link>}
      {ctx?.user ? (
        <>
          <Link href="/calendario" data-tour="calendario" className="hover:text-brand-600">{t("Calendario")}</Link>
          <Link href="/mi-cuenta" data-tour="mi-cuenta" className="hover:text-brand-600">{t("Mi cuenta")}</Link>
          <form action={signOut}>
            <button className="rounded-lg border border-slate-300 px-3 py-1 hover:bg-slate-50">{t("Salir")}</button>
          </form>
        </>
      ) : (
        <Link href="/login" className="btn py-1">
          {t("Entrar")}
        </Link>
      )}
      <LanguageSwitcher />
    </>
  );

  return (
    <header className="border-b border-slate-200 bg-white text-slate-800">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold">
          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" width={40} height={40} className="h-10 w-10 object-contain" />
          )}
          <span className="text-brand-gradient text-xl font-extrabold">{name}</span>
        </Link>
        <nav className="hidden items-center gap-4 text-sm md:flex">{links}</nav>
        <MobileMenu>{links}</MobileMenu>
      </div>
      {ctx?.user && <GuidedTour role={ctx.isTenantAdmin ? "empresa" : instructor?.status === "approved" ? "maestro" : "alumno"} />}
    </header>
  );
}
