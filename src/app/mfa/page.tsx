import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { mfaState } from "@/lib/mfa";
import { safePath } from "@/lib/safe-path";
import { signOut } from "../login/actions";
import { verifyMfa } from "./actions";

export const metadata = { title: "Verificación en dos pasos" };

export default async function MfaPage({ searchParams }: PageProps<"/mfa">) {
  const sp = await searchParams;
  const next = safePath(sp.next);
  const { supabase, user } = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (!(await mfaState(supabase)).needsCode) redirect(next);

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <div className="card">
        <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">Verificación en dos pasos</p>
        <h1 className="mt-1 text-2xl font-bold">Escribe el código de tu app</h1>
        <p className="mt-2 text-sm text-slate-600">Abre Google Authenticator, Microsoft Authenticator u otra app autenticadora y escribe el código de 6 dígitos de esta cuenta.</p>
        {sp.error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">El código no es correcto. Escribe el que se ve ahora en la app; cambia cada 30 segundos.</p>}
        <form action={verifyMfa} className="mt-6 space-y-4">
          <input type="hidden" name="next" value={next} />
          <input
            className="input text-center font-mono text-2xl tracking-[0.5em]"
            name="code"
            aria-label="Código de 6 dígitos"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            required
            autoFocus
            placeholder="000000"
          />
          <button className="btn w-full">Verificar</button>
        </form>
        <details className="mt-6 text-sm text-slate-600">
          <summary className="cursor-pointer font-semibold">Perdí mi teléfono</summary>
          <p className="mt-2">Escribe al administrador de la plataforma desde tu correo registrado. Después de confirmar tu identidad, quitará la app de tu cuenta para que actives una nueva.</p>
        </details>
        <form action={signOut} className="mt-4 text-center">
          <button className="text-sm text-slate-500 hover:underline">Salir</button>
        </form>
      </div>
    </div>
  );
}
