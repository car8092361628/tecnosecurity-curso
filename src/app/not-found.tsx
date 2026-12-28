import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";

export const generateMetadata = pageMetadata("Página no encontrada");

export default async function NotFound() {
  const { t } = await getT();
  return (
    <div className="mx-auto max-w-lg px-4 py-20 text-center">
      <p className="text-5xl font-extrabold text-brand-gradient">404</p>
      <h1 className="mt-3 text-2xl font-bold">{t("No encontramos esta página")}</h1>
      <p className="mt-2 text-slate-600">{t("Puede que la dirección esté mal escrita o que el curso ya no esté publicado.")}</p>
      <div className="mt-6 flex justify-center gap-3">
        <Link href="/cursos" className="btn">{t("Ver el catálogo")}</Link>
        <Link href="/" className="btn-light">{t("Ir al inicio")}</Link>
      </div>
    </div>
  );
}
