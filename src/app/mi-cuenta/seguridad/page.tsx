import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { verifiedTotp } from "@/lib/mfa";
import { safePath } from "@/lib/safe-path";
import { removeTotp } from "@/app/mfa/actions";
import { TotpEnroll } from "@/components/totp-enroll";

export const metadata = { title: "Seguridad de la cuenta" };

export default async function SecurityPage({ searchParams }: PageProps<"/mi-cuenta/seguridad">) {
  const sp = await searchParams;
  const { supabase, isTenantAdmin } = await requireUser("/mi-cuenta/seguridad");
  const factors = await verifiedTotp(supabase);
  const next = typeof sp.next === "string" ? safePath(sp.next, "") : "";
  const required = isTenantAdmin || sp.obligatorio === "1";

  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <Link href="/mi-cuenta" className="text-sm font-semibold text-brand-700 hover:underline">← Mi cuenta</Link>
      <h1 className="mt-2 text-3xl font-extrabold">Seguridad de la cuenta</h1>

      {sp.obligatorio === "1" && factors.length === 0 && (
        <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
          Para entrar a los paneles de administración o de instructor necesitas activar la verificación en dos pasos. Tarda un minuto.
        </p>
      )}
      {sp.ok && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">¡Listo! La verificación en dos pasos quedó activada.</p>}
      {sp.quitada && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Quitamos la app de tu cuenta.</p>}
      {sp.error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">No se pudo quitar la app. Inténtalo de nuevo.</p>}

      <section className="card mt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Verificación en dos pasos</h2>
            <p className="mt-1 text-sm text-slate-600">
              Además de tu contraseña, al entrar te pediremos un código de 6 dígitos de una app en tu teléfono. Aunque alguien conozca tu contraseña, no podrá entrar.
            </p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${factors.length ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-600"}`}>
            {factors.length ? "Activada" : required ? "Obligatoria, sin activar" : "Sin activar"}
          </span>
        </div>

        {factors.length > 0 ? (
          <ul className="mt-5 space-y-2">
            {factors.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm">
                <span>
                  App autenticadora · activada el {new Date(f.created_at).toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric" })}
                </span>
                <form action={removeTotp}>
                  <input type="hidden" name="factor_id" value={f.id} />
                  <button className="text-sm font-semibold text-red-700 hover:underline">Quitar</button>
                </form>
              </li>
            ))}
            {required && <li className="text-xs text-slate-500">Si la quitas, tendrás que activar otra para volver a entrar a tu panel.</li>}
          </ul>
        ) : (
          <div className="mt-5">
            <TotpEnroll next={next || "/mi-cuenta/seguridad?ok=1"} />
          </div>
        )}
      </section>

      <section className="card mt-6">
        <h2 className="text-xl font-bold">Contraseña</h2>
        <p className="mt-1 text-sm text-slate-600">Usa al menos 8 caracteres y no la repitas en otros sitios.</p>
        <Link className="btn-secondary mt-4" href="/recuperar">Cambiar contraseña</Link>
      </section>
    </div>
  );
}
