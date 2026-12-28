import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { requestPasswordReset } from "../login/actions";

export const generateMetadata = pageMetadata("Recuperar contraseña");

export default async function RecoverPage({ searchParams }: PageProps<"/recuperar">) {
  const { t } = await getT();
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <h1 className="text-2xl font-bold">{t("¿Olvidaste tu contraseña?")}</h1>
        {sp.enviado ? (
          <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">
            {t("Si el correo está registrado, te enviamos un enlace para elegir una contraseña nueva. Revisa también la carpeta de spam y ábrelo en este mismo navegador.")}
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-600">{t("Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva.")}</p>
            {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <form action={requestPasswordReset} className="mt-6 space-y-4">
              <div><label className="label" htmlFor="email">{t("Correo")}</label><input className="input" id="email" name="email" type="email" required autoComplete="email" /></div>
              <button className="btn w-full">{t("Enviar enlace")}</button>
            </form>
          </>
        )}
        <p className="mt-6 text-center text-sm"><Link className="font-semibold text-brand-700" href="/login">{t("Volver a entrar")}</Link></p>
      </div>
    </div>
  );
}
