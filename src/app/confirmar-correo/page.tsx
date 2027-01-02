import Link from "next/link";
import { d1Binding } from "@/lib/d1/conexion";
import { safePath } from "@/lib/safe-path";
import { confirmEmailCode, pendingConfirmEmail, resendEmailCode } from "../login/actions";

export const metadata = { title: "Confirma tu correo" };

/** c•••@dominio.com: para que la persona reconozca su correo sin mostrarlo entero. */
function mask(email: string) {
  const [user, domain] = email.split("@");
  if (!domain) return "";
  return `${user.slice(0, 1)}•••@${domain}`;
}

export default async function ConfirmEmailPage({ searchParams }: PageProps<"/confirmar-correo">) {
  const sp = await searchParams;
  const next = safePath(sp.next);
  const error = typeof sp.error === "string" ? sp.error : null;
  const email = await pendingConfirmEmail();

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <h1 className="text-2xl font-bold">Confirma tu correo</h1>
        {email ? (
          <>
            <p className="mt-2 text-sm text-slate-600">
              Te enviamos un código de verificación a <strong>{mask(email)}</strong>. Escríbelo aquí para activar tu cuenta. Si no lo ves, revisa la carpeta de spam.
            </p>
            {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            {sp.enviado && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Te enviamos un código nuevo.</p>}
            <form action={confirmEmailCode} className="mt-6 space-y-4">
              <input type="hidden" name="next" value={next} />
              <div>
                <label className="label" htmlFor="code">Código de verificación</label>
                <input
                  className="input text-center font-mono text-2xl tracking-[0.5em]"
                  id="code"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 ]{6,12}"
                  maxLength={12}
                  required
                  autoFocus
                  placeholder="000000"
                />
              </div>
              <button className="btn w-full">Confirmar cuenta</button>
            </form>
            <form action={resendEmailCode} className="mt-4 text-center">
              <input type="hidden" name="next" value={next} />
              <button className="text-sm font-semibold text-brand-700 hover:underline">No me llegó: enviar otro código</button>
            </form>
            {/* Con las cuentas en D1 el correo trae solo el código. */}
            {!d1Binding() && <p className="mt-4 text-center text-xs text-slate-500">También puedes abrir el enlace del correo en este mismo navegador.</p>}
          </>
        ) : (
          <p className="mt-4 text-sm text-slate-600">
            No hay ninguna cuenta esperando confirmación en este navegador. <Link className="font-semibold text-brand-700" href={`/login?next=${encodeURIComponent(next)}`}>Entrar</Link>
          </p>
        )}
      </div>
    </div>
  );
}
