import type { Metadata } from "next";
import type { CSSProperties } from "react";
import "./globals.css";
import Link from "next/link";
import { Header } from "@/components/header";
import { Tracker } from "@/components/tracker";
import { InvitationBar } from "@/components/invitation-bar";
import { cookies } from "next/headers";
import { currentOrigin, DEFAULT_TENANT_SLUG, getTenant, SITE_COOKIE } from "@/lib/tenant";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const tenant = isSupabaseConfigured() ? await getTenant() : null;
  const name = tenant?.name ?? "TecnoSecurity";
  const description = `Cursos de ${name}, con clases grabadas y en vivo y certificados verificables con código QR.`;
  const logo = tenant ? tenant.logo_url : "/logo.png";
  return {
    metadataBase: new URL(await currentOrigin()),
    title: { default: `${name} | Cursos`, template: `%s | ${name}` },
    description,
    openGraph: { type: "website", siteName: name, locale: "es_ES", title: `${name} | Cursos`, description, images: logo ? [logo] : undefined },
    twitter: { card: "summary" },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const tenant = isSupabaseConfigured() ? await getTenant() : null;
  // Se está viendo el sitio de otra empresa elegido con /e/[slug] (sin dominio propio).
  const viaLink = tenant && tenant.slug !== DEFAULT_TENANT_SLUG && (await cookies()).get(SITE_COOKIE)?.value === tenant.slug;
  const brand = {
    "--brand-from": tenant?.color_from ?? "#0466b1",
    "--brand-to": tenant?.color_to ?? "#019a40",
  } as CSSProperties;
  return (
    <html lang="es" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-slate-50 text-slate-900" style={brand}>
        {tenant && <Tracker tenantId={tenant.id || null} />}
        {viaLink && (
          <div className="bg-slate-900 px-4 py-1.5 text-center text-xs text-white">
            Estás en el sitio de {tenant.name}. <a className="font-semibold underline" href={`/e/${DEFAULT_TENANT_SLUG}`}>Salir a la plataforma principal</a>
          </div>
        )}
        {tenant && <InvitationBar />}
        <Header />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white py-8 text-center text-sm text-slate-500">
          © {new Date().getFullYear()} {tenant?.name ?? "TecnoSecurity"} · <Link className="hover:underline" href="/verificar">Verificar un certificado</Link> · <Link className="hover:underline" href="/empresas">Para empresas</Link> · <Link className="hover:underline" href="/privacidad">Privacidad</Link> · <Link className="hover:underline" href="/terminos">Términos</Link>
        </footer>
      </body>
    </html>
  );
}
