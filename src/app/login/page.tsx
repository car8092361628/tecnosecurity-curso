import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { safePath } from "@/lib/safe-path";
import { signIn, signInWithProvider, signUp } from "./actions";
import { enabledOAuthProviders } from "@/lib/oauth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";

export const generateMetadata = pageMetadata("Entrar");

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { t } = await getT();
  const sp = await searchParams;
  const mode = sp.mode === "registro" ? "registro" : "entrar";
  const next = safePath(sp.next);
  const error = typeof sp.error === "string" ? sp.error : null;
  const info = typeof sp.info === "string" ? sp.info : null;
  const fromNext = next.startsWith("/registro/instructor") ? "instructor" : next.startsWith("/registro/empresa") ? "empresa" : null;
  const role = sp.role === "instructor" || sp.role === "empresa" ? sp.role : fromNext ?? "alumno";
  const roles = [
    { value: "alumno", title: t("Alumno"), text: t("Quiero tomar cursos.") },
    { value: "instructor", title: t("Instructor"), text: t("Quiero enseñar y vender mis cursos.") },
    { value: "empresa", title: t("Empresa"), text: t("Quiero capacitar a mi equipo o mis clientes.") },
  ];

  if (!isSupabaseConfigured()) return <SetupNotice />;
  const providers = await enabledOAuthProviders();

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <h1 className="text-2xl font-bold">{mode === "registro" ? t("Crea tu cuenta") : t("Entra a tu cuenta")}</h1>
        {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {info && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{info}</p>}
        <form action={mode === "registro" ? signUp : signIn} className="group/form mt-6 space-y-4">
          <input type="hidden" name="next" value={next} />
          {mode === "registro" && (
            <fieldset>
              <legend className="label">{t("¿Cómo quieres registrarte?")}</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {roles.map((r) => (
                  <label key={r.value} className="flex cursor-pointer flex-col rounded-lg border border-slate-200 p-3 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                    <span className="flex items-center gap-2 font-semibold">
                      <input type="radio" name="role" value={r.value} defaultChecked={r.value === role} className="accent-brand-600" />
                      {r.title}
                    </span>
                    <span className="mt-1 text-xs text-slate-600">{r.text}</span>
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-slate-500">{t("Instructores y empresas llenan después una solicitud con sus documentos, y la aprobamos.")}</p>
            </fieldset>
          )}
          {mode === "registro" && (
            <div className="hidden group-has-[input[value=empresa]:checked]/form:block">
              <label className="label" htmlFor="company_name">{t("Nombre de la empresa")}</label>
              <input className="input" id="company_name" name="company_name" maxLength={80} placeholder={t("Ej.: Demo S.R.L.")} />
              <p className="mt-3 text-sm font-semibold text-slate-700">{t("Datos de la persona responsable")}</p>
            </div>
          )}
          {mode === "registro" && (
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label" htmlFor="first_name">{t("Nombre")}</label><input className="input" id="first_name" name="first_name" required /></div>
              <div><label className="label" htmlFor="last_name">{t("Apellidos")}</label><input className="input" id="last_name" name="last_name" required /></div>
            </div>
          )}
          {providers.length > 0 && (
            <div className="space-y-2">
              {providers.includes("google") && (
                <button formAction={signInWithProvider} formNoValidate name="provider" value="google" className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-800 hover:bg-slate-50">
                  <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
                  {t("Continuar con Google")}
                </button>
              )}
              {providers.includes("apple") && (
                <button formAction={signInWithProvider} formNoValidate name="provider" value="apple" className="flex w-full items-center justify-center gap-2 rounded-lg bg-black px-4 py-2 font-semibold text-white hover:bg-slate-800">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 fill-current"><path d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31-1.03-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.74-.78-2.86-.76-1.47.02-2.83.86-3.59 2.17-1.53 2.65-.39 6.58 1.1 8.73.73 1.05 1.6 2.23 2.73 2.19 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.07 2.65-2.13.84-1.22 1.18-2.4 1.2-2.46-.03-.01-2.29-.88-2.3-3.48zM14.2 6.13c.6-.73 1.01-1.75.9-2.76-.87.04-1.92.58-2.54 1.31-.56.64-1.05 1.67-.92 2.66.97.08 1.96-.49 2.56-1.21z"/></svg>
                  {t("Continuar con Apple")}
                </button>
              )}
              <p className="flex items-center gap-3 py-1 text-xs text-slate-500"><span className="h-px flex-1 bg-slate-200" />{t("o con tu correo")}<span className="h-px flex-1 bg-slate-200" /></p>
            </div>
          )}
          <div><label className="label" htmlFor="email">{t("Correo")}</label><input className="input" id="email" name="email" type="email" required autoComplete="email" /></div>
          <div><label className="label" htmlFor="password">{t("Contraseña")}</label><input className="input" id="password" name="password" type="password" minLength={8} required autoComplete={mode === "registro" ? "new-password" : "current-password"} /></div>
          <button className="btn w-full">{mode === "registro" ? t("Crear cuenta") : t("Entrar")}</button>
          {mode === "entrar" && (
            <p className="text-center text-sm"><Link className="text-brand-700 hover:underline" href="/recuperar">{t("¿Olvidaste tu contraseña?")}</Link></p>
          )}
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          {mode === "registro" ? (
            <>{t("¿Ya tienes cuenta?")} <Link className="font-semibold text-brand-700" href={`/login?next=${encodeURIComponent(next)}`}>{t("Entra")}</Link></>
          ) : (
            <>{t("¿No tienes cuenta?")} <Link className="font-semibold text-brand-700" href={`/login?mode=registro&next=${encodeURIComponent(next)}`}>{t("Regístrate gratis")}</Link></>
          )}
        </p>
      </div>
    </div>
  );
}
