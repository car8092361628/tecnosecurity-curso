import type { Metadata } from "next";
import "./globals.css";
import Link from "next/link";
import { Header } from "@/components/header";
import { siteUrl } from "@/lib/certificates";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: "TecnoSecurity | Cursos de tecnología y seguridad", template: "%s | TecnoSecurity" },
  description:
    "Cursos prácticos de tecnología y seguridad, con clases grabadas y en vivo y certificados verificables con código QR.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-slate-50 text-slate-900">
        <Header />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white py-8 text-center text-sm text-slate-500">
          © {new Date().getFullYear()} TecnoSecurity · <Link className="hover:underline" href="/verificar">Verificar un certificado</Link>
        </footer>
      </body>
    </html>
  );
}
