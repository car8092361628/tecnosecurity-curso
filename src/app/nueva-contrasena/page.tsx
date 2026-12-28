import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { updatePassword } from "../login/actions";

export const generateMetadata = pageMetadata("Nueva contraseña");

export default async function NewPasswordPage({ searchParams }: PageProps<"/nueva-contrasena">) {
  const { t } = await getT();
  const sp = await searchParams;
  const error = typeof sp.error === "string" ? sp.error : null;
  const { user } = await getCurrentUser();
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <h1 className="text-2xl font-bold">{t("Elige tu nueva contraseña")}</h1>
        {!user ? (
          <p className="mt-4 text-sm text-slate-600">
            {t("El enlace venció o no es válido.")} <Link className="font-semibold text-brand-700" href="/recuperar">{t("Pide uno nuevo")}</Link>.
          </p>
        ) : (
          <>
            {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <form action={updatePassword} className="mt-6 space-y-4">
              <div><label className="label" htmlFor="password">{t("Contraseña nueva")}</label><input className="input" id="password" name="password" type="password" minLength={8} required autoComplete="new-password" /></div>
              <div><label className="label" htmlFor="confirm">{t("Repítela")}</label><input className="input" id="confirm" name="confirm" type="password" minLength={8} required autoComplete="new-password" /></div>
              <button className="btn w-full">{t("Guardar contraseña")}</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
