import Link from "next/link";
import { signIn, signUp } from "./actions";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";

export const metadata = { title: "Entrar" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const mode = sp.mode === "registro" ? "registro" : "entrar";
  const next = typeof sp.next === "string" ? sp.next : "/";
  const error = typeof sp.error === "string" ? sp.error : null;
  const info = typeof sp.info === "string" ? sp.info : null;

  if (!isSupabaseConfigured()) return <SetupNotice />;

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <h1 className="text-2xl font-bold">{mode === "registro" ? "Crea tu cuenta" : "Entra a tu cuenta"}</h1>
        {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {info && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{info}</p>}
        <form action={mode === "registro" ? signUp : signIn} className="mt-6 space-y-4">
          <input type="hidden" name="next" value={next} />
          {mode === "registro" && (
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label" htmlFor="first_name">Nombre</label><input className="input" id="first_name" name="first_name" required /></div>
              <div><label className="label" htmlFor="last_name">Apellidos</label><input className="input" id="last_name" name="last_name" required /></div>
            </div>
          )}
          <div><label className="label" htmlFor="email">Correo</label><input className="input" id="email" name="email" type="email" required autoComplete="email" /></div>
          <div><label className="label" htmlFor="password">Contraseña</label><input className="input" id="password" name="password" type="password" minLength={8} required autoComplete={mode === "registro" ? "new-password" : "current-password"} /></div>
          <button className="btn w-full">{mode === "registro" ? "Crear cuenta" : "Entrar"}</button>
          {mode === "entrar" && (
            <p className="text-center text-sm"><Link className="text-brand-700 hover:underline" href="/recuperar">¿Olvidaste tu contraseña?</Link></p>
          )}
        </form>
        <p className="mt-6 text-center text-sm text-slate-600">
          {mode === "registro" ? (
            <>¿Ya tienes cuenta? <Link className="font-semibold text-brand-700" href={`/login?next=${encodeURIComponent(next)}`}>Entra</Link></>
          ) : (
            <>¿No tienes cuenta? <Link className="font-semibold text-brand-700" href={`/login?mode=registro&next=${encodeURIComponent(next)}`}>Regístrate gratis</Link></>
          )}
        </p>
      </div>
    </div>
  );
}
