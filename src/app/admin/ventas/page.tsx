import { requireAdmin } from "@/lib/auth";
import { formatMoney, isPayPalConfigured } from "@/lib/paypal";
import { TRANSFER, transferWhatsapp } from "@/lib/transfers";
import { memberName, tenantMembers } from "@/lib/tenant-admin";
import { LocalTime } from "@/components/local-time";
import { confirmTransfer, deletePayout, recordPayout, refundSale, setInstructorShare, setWhatsapp, voidTransfer } from "./actions";

export const metadata = { title: "Ventas" };

type Balance = { instructor_id: string; display_name: string; payout_email: string | null; earned_cents: number; paid_cents: number; sales: number };

export default async function AdminSales({ searchParams }: PageProps<"/admin/ventas">) {
  const sp = await searchParams;
  const { supabase, tenant, profile } = await requireAdmin();
  const [{ data: settings }, { data: payments }, { data: balances }, { data: payouts }, { data: transfers }, whatsapp] = await Promise.all([
    supabase.rpc("tenant_private", { p_tenant: tenant.id }).maybeSingle<{ instructor_share: number }>(),
    supabase
      .from("payments")
      .select("id, course_title, amount_cents, instructor_cents, platform_cents, refunded_cents, status, provider, provider_order_id, completed_at, created_at")
      .eq("tenant_id", tenant.id)
      .in("status", ["completed", "refunded", "failed"])
      .order("created_at", { ascending: false })
      .limit(300),
    supabase.rpc("instructor_balances", { p_tenant: tenant.id }),
    supabase.from("payouts").select("id, instructor_id, amount_cents, note, paid_at").eq("tenant_id", tenant.id).order("paid_at", { ascending: false }).limit(100),
    supabase.from("payments").select("id, user_id, course_title, amount_cents, currency, provider_order_id, created_at").eq("tenant_id", tenant.id).eq("provider", TRANSFER).eq("status", "pending").order("created_at", { ascending: false }).limit(200),
    transferWhatsapp(supabase, tenant.id),
  ]);
  const people = new Map(transfers?.length ? (await tenantMembers(supabase, tenant.id)).map((m) => [m.user_id, m]) : []);
  const completed = (payments ?? []).filter((p) => p.status === "completed");
  // Los cursos comprados juntos en el carrito comparten la orden.
  const perOrder = new Map<string, number>();
  for (const p of payments ?? []) perOrder.set(p.provider_order_id, (perOrder.get(p.provider_order_id) ?? 0) + 1);
  const canRefund = Boolean(profile?.is_super_admin) && isPayPalConfigured();
  const total = completed.reduce((s, p) => s + p.amount_cents - p.refunded_cents, 0);
  const platform = completed.reduce((s, p) => s + p.platform_cents, 0);
  const list = ((balances ?? []) as Balance[]).filter((b) => Number(b.earned_cents) > 0 || Number(b.paid_cents) > 0);
  const nameOf = new Map(((balances ?? []) as Balance[]).map((b) => [b.instructor_id, b.display_name]));
  const owed = list.reduce((s, b) => s + Math.max(0, Number(b.earned_cents) - Number(b.paid_cents)), 0);

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-2xl font-bold">Ventas</h1>
        {!isPayPalConfigured() && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Los pagos todavía no están activos. Falta configurar las claves de PayPal (mira el README, sección «Cobros»).
          </p>
        )}
        {typeof sp.ok === "string" && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{sp.ok}</p>}
        {typeof sp.error === "string" && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card"><p className="text-sm text-slate-500">Vendido</p><p className="mt-1 text-2xl font-bold">{formatMoney(total)}</p><p className="text-xs text-slate-500">{completed.length} ventas</p></div>
        <div className="card"><p className="text-sm text-slate-500">Para la plataforma</p><p className="mt-1 text-2xl font-bold">{formatMoney(platform)}</p><p className="text-xs text-slate-500">Antes de la comisión de PayPal</p></div>
        <div className="card border-amber-300"><p className="text-sm text-slate-500">Debes a instructores</p><p className="mt-1 text-2xl font-bold text-amber-700">{formatMoney(owed)}</p></div>
      </div>

      <section>
        <h2 className="text-xl font-bold">Últimas ventas</h2>
        <p className="mt-1 text-sm text-slate-500">Cada curso es una venta. Si se compraron varios juntos, comparten la orden de PayPal.{canRefund && " Para devolver el dinero de un curso, hazlo aquí con «Devolver»: así se quita solo ese curso."}</p>
        <div className="card mt-3 max-h-[28rem] overflow-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500"><tr><th className="p-3">Fecha</th><th className="p-3">Curso</th><th className="p-3">Estado</th><th className="p-3 text-right">Precio</th><th className="p-3 text-right">Instructor</th><th className="p-3 text-right">Plataforma</th><th className="p-3">Orden o código</th></tr></thead>
            <tbody>
              {(payments ?? []).map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="p-3">{new Date(p.completed_at ?? p.created_at).toLocaleDateString("es")}</td>
                  <td className="p-3">{p.course_title}</td>
                  <td className="p-3">{{ completed: "Pagado", refunded: "Reembolsado", failed: "Rechazado" }[p.status as string] ?? p.status}{p.status === "completed" && p.refunded_cents > 0 && ` (devuelto ${formatMoney(p.refunded_cents)})`}</td>
                  <td className="p-3 text-right">{formatMoney(p.amount_cents)}</td>
                  <td className="p-3 text-right">{formatMoney(p.instructor_cents)}</td>
                  <td className="p-3 text-right">{formatMoney(p.platform_cents)}</td>
                  <td className="p-3 text-xs text-slate-500">
                    <span className="font-mono">{p.provider_order_id}</span>
                    {(perOrder.get(p.provider_order_id) ?? 0) > 1 && <span className="block">Carrito de {perOrder.get(p.provider_order_id)} cursos</span>}
                    {p.provider === TRANSFER && p.status === "completed" && (
                      <details className="font-sans">
                        <summary className="cursor-pointer text-red-600">Anular</summary>
                        <form action={voidTransfer} className="mt-1"><input type="hidden" name="order" value={p.provider_order_id} /><button className="text-red-600 underline">Sí, anular y quitarle el curso</button></form>
                      </details>
                    )}
                    {canRefund && p.provider === "paypal" && p.status === "completed" && p.amount_cents > p.refunded_cents && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-red-600 hover:underline">Devolver</summary>
                        <form action={refundSale} className="mt-1 space-y-1">
                          <input type="hidden" name="id" value={p.id} />
                          <p>Se devolverán {formatMoney(p.amount_cents - p.refunded_cents)} al alumno y perderá el acceso a este curso. No se puede deshacer.</p>
                          <label className="block font-semibold text-slate-700">
                            Código de tu app autenticadora
                            <input className="input mt-1 w-28 font-mono" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required placeholder="000000" />
                          </label>
                          <button className="rounded border border-red-300 px-2 py-1 font-semibold text-red-700 hover:bg-red-50">Sí, devolver el dinero</button>
                        </form>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
              {(payments ?? []).length === 0 && <tr><td colSpan={7} className="p-4 text-slate-500">Todavía no hay ventas.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section id="transferencias">
        <h2 className="text-xl font-bold">Transferencias por confirmar</h2>
        <p className="mt-1 text-sm text-slate-500">
          El alumno te escribe por WhatsApp con su código. Confirma solo cuando veas el dinero en tu cuenta: al confirmar queda inscrito en el curso.
        </p>
        <form action={setWhatsapp} className="card mt-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="whatsapp">WhatsApp donde te escriben los alumnos</label>
            <input id="whatsapp" className="input w-60" name="whatsapp" type="tel" maxLength={30} defaultValue={whatsapp ? `+${whatsapp}` : ""} placeholder="+1 809 555 0100" />
          </div>
          <p className="min-w-48 flex-1 text-sm text-slate-500">{whatsapp ? "Los alumnos ven la opción de pagar por transferencia en los cursos de pago. Déjalo vacío para quitarla." : "Escribe tu número para ofrecer el pago por transferencia en los cursos de pago."}</p>
          <button className="btn-secondary">Guardar</button>
        </form>
        <div className="mt-3 space-y-3">
          {(transfers ?? []).map((p) => {
            const who = people.get(p.user_id ?? "");
            return (
              <div key={p.id} className="card flex flex-wrap items-end gap-4">
                <div className="min-w-60 flex-1">
                  <p className="font-mono text-sm font-bold">{p.provider_order_id}</p>
                  <p>{p.course_title} · <strong>{formatMoney(p.amount_cents, p.currency)}</strong></p>
                  <p className="text-sm text-slate-500">{who ? `${memberName(who)} · ${who.email}` : "Alumno"} · <LocalTime value={p.created_at} /></p>
                </div>
                <form action={confirmTransfer} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="order" value={p.provider_order_id} />
                  <div><label className="label" htmlFor={`ref-${p.id}`}>Referencia del banco (opcional)</label><input id={`ref-${p.id}`} className="input w-48" name="reference" maxLength={100} /></div>
                  <button className="btn">Confirmar pago</button>
                </form>
                <form action={voidTransfer}><input type="hidden" name="order" value={p.provider_order_id} /><button className="py-2 text-sm text-red-600 hover:underline">Descartar</button></form>
              </div>
            );
          })}
          {(transfers ?? []).length === 0 && <p className="text-sm text-slate-500">No hay transferencias por confirmar.</p>}
        </div>
      </section>

      <form action={setInstructorShare} className="card flex flex-wrap items-end gap-3">
        <div>
          <label className="label">Porcentaje para el instructor en cada venta</label>
          <div className="flex items-center gap-2"><input className="input w-24" type="number" name="instructor_share" min={0} max={100} defaultValue={settings?.instructor_share ?? 70} /> %</div>
        </div>
        <p className="flex-1 text-sm text-slate-500">El resto queda para la plataforma. Los cursos sin instructor (los tuyos) dejan el 100% para la plataforma.</p>
        <button className="btn-secondary">Guardar</button>
      </form>

      <section>
        <h2 className="text-xl font-bold">Saldo de instructores</h2>
        <p className="mt-1 text-sm text-slate-500">Págales por PayPal a su correo y luego registra aquí el pago para llevar la cuenta.</p>
        <div className="mt-3 space-y-3">
          {list.map((b) => {
            const due = Math.max(0, Number(b.earned_cents) - Number(b.paid_cents));
            return (
              <div key={b.instructor_id} className="card flex flex-wrap items-end gap-4">
                <div className="min-w-48 flex-1">
                  <p className="font-bold">{b.display_name}</p>
                  <p className="text-sm text-slate-500">{b.payout_email ?? "Sin correo de PayPal"} · {b.sales} ventas</p>
                  <p className="text-sm">Ganado {formatMoney(Number(b.earned_cents))} · Pagado {formatMoney(Number(b.paid_cents))} · <strong>Por pagar {formatMoney(due)}</strong></p>
                </div>
                <form action={recordPayout} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="instructor_id" value={b.instructor_id} />
                  <div><label className="label">Monto (USD)</label><input className="input w-28" name="amount" type="number" step="0.01" min="0.01" defaultValue={due ? (due / 100).toFixed(2) : ""} required /></div>
                  <div><label className="label">Nota</label><input className="input w-40" name="note" placeholder="PayPal, enero" /></div>
                  <button className="btn-secondary">Registrar pago</button>
                </form>
              </div>
            );
          })}
          {list.length === 0 && <p className="text-sm text-slate-500">Todavía no hay ventas de instructores.</p>}
        </div>
      </section>

      {(payouts ?? []).length > 0 && (
        <section>
          <h2 className="text-xl font-bold">Pagos registrados a instructores</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {(payouts ?? []).map((p) => (
              <li key={p.id} className="card flex flex-wrap items-center justify-between gap-3">
                <span>{new Date(p.paid_at).toLocaleDateString("es")} · {nameOf.get(p.instructor_id) ?? "Instructor"} {p.note && <span className="text-slate-500">· {p.note}</span>}</span>
                <span className="flex items-center gap-3">
                  <strong>{formatMoney(p.amount_cents)}</strong>
                  <form action={deletePayout}><input type="hidden" name="id" value={p.id} /><button className="text-xs text-red-600 hover:underline">Borrar</button></form>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
