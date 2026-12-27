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
  const fromNext = next.startsWith("/registro/instructor") ? "instructor" : next.startsWith("/registro/empresa") ? "empresa" : null;
  const role = sp.role === "instructor" || sp.role === "empresa" ? sp.role : fromNext ?? "alumno";
  const roles = [
    { value: "alumno", title: "Alumno", text: "Quiero tomar cursos." },
    { value: "instructor", title: "Instructor", text: "Quiero enseñar y vender mis cursos." },
    { value: "empresa", title: "Empresa", text: "Quiero capacitar a mi equipo o mis clientes." },
  ];

  if (!isSupabaseConfigured()) return <SetupNotice />;

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <h1 className="text-2xl font-bold">{mode === "registro" ? "Crea tu cuenta" : "Entra a tu cuenta"}</h1>
        {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {info && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{info}</p>}
        <form action={mode === "registro" ? signUp : signIn} className="group/form mt-6 space-y-4">
          <input type="hidden" name="next" value={next} />
          {mode === "registro" && (
            <fieldset>
              <legend className="label">¿Cómo quieres registrarte?</legend>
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
              <p className="mt-2 text-xs text-slate-500">Instructores y empresas llenan después una solicitud con sus documentos, y la aprobamos.</p>
            </fieldset>
          )}
          {mode === "registro" && (
            <div className="hidden group-has-[input[value=empresa]:checked]/form:block">
              <label className="label" htmlFor="company_name">Nombre de la empresa</label>
              <input className="input" id="company_name" name="company_name" maxLength={80} placeholder="Ej.: Demo S.R.L." />
              <p className="mt-3 text-sm font-semibold text-slate-700">Datos de la persona responsable</p>
            </div>
          )}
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
