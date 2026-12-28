import { getT } from "@/i18n/server";
import { LOCALE_TAG } from "@/i18n/config";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import "./globals.css";
import Link from "next/link";
import { Header } from "@/components/header";
import { Tracker } from "@/components/tracker";
import { I18nProvider } from "@/components/i18n-provider";
import { InvitationBar } from "@/components/invitation-bar";
import { cookies } from "next/headers";
import { currentOrigin, DEFAULT_TENANT_SLUG, getTenant, SITE_COOKIE } from "@/lib/tenant";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const tenant = isSupabaseConfigured() ? await getTenant() : null;
  const name = tenant?.name ?? "TecnoSecurity";
  const { lang, t } = await getT();
  const description = t("Cursos de {name}, con clases grabadas y en vivo y certificados verificables con código QR.", { name });
  const logo = tenant ? tenant.logo_url : "/logo.png";
  return {
    metadataBase: new URL(await currentOrigin()),
    title: { default: `${name} | ${t("Cursos")}`, template: `%s | ${name}` },
    description,
    openGraph: { type: "website", siteName: name, locale: LOCALE_TAG[lang], title: `${name} | ${t("Cursos")}`, description, images: logo ? [logo] : undefined },
    twitter: { card: "summary" },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { lang, t } = await getT();
  const tenant = isSupabaseConfigured() ? await getTenant() : null;
  // Se está viendo el sitio de otra empresa elegido con /e/[slug] (sin dominio propio).
  const viaLink = tenant && tenant.slug !== DEFAULT_TENANT_SLUG && (await cookies()).get(SITE_COOKIE)?.value === tenant.slug;
  const brand = {
    "--brand-from": tenant?.color_from ?? "#0466b1",
    "--brand-to": tenant?.color_to ?? "#019a40",
  } as CSSProperties;
  return (
    <html lang={lang} className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-slate-50 text-slate-900" style={brand}>
        <I18nProvider lang={lang}>
        {tenant && <Tracker tenantId={tenant.id || null} />}
        {viaLink && (
          <div className="bg-slate-900 px-4 py-1.5 text-center text-xs text-white">
            {t("Estás en el sitio de {name}.", { name: tenant.name })} <a className="font-semibold underline" href={`/e/${DEFAULT_TENANT_SLUG}`}>{t("Salir a la plataforma principal")}</a>
          </div>
        )}
        {tenant && <InvitationBar />}
        <Header />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white py-8 text-center text-sm text-slate-500">
          © {new Date().getFullYear()} {tenant?.name ?? "TecnoSecurity"} · <Link className="hover:underline" href="/verificar">{t("Verificar un certificado")}</Link> · <Link className="hover:underline" href="/empresas">{t("Para empresas")}</Link> · <Link className="hover:underline" href="/privacidad">{t("Privacidad")}</Link> · <Link className="hover:underline" href="/terminos">{t("Términos")}</Link>
        </footer>
        </I18nProvider>
      </body>
    </html>
  );
}
