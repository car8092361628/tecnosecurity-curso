import Link from "next/link";
import { requireInstructor } from "@/lib/auth";
import { formatPrice } from "@/lib/paypal";
import { savePayoutEmail } from "./actions";

export const metadata = { title: "Mis ventas" };

type Balance = { instructor_id: string; earned_cents: number; paid_cents: number; sales: number; payout_email: string | null };

export default async function InstructorSales({ searchParams }: PageProps<"/instructor/ventas">) {
  const sp = await searchParams;
  const { supabase, user, tenant } = await requireInstructor();
  const [{ data: balances }, { data: sales }, { data: payouts }] = await Promise.all([
    supabase.rpc("instructor_balances", { p_tenant: tenant.id }),
    supabase
      .from("payments")
      .select("id, course_title, amount_cents, instructor_cents, instructor_share, status, completed_at, refunded_at")
      .eq("tenant_id", tenant.id)
      .eq("instructor_id", user.id)
      .in("status", ["completed", "refunded"])
      .order("completed_at", { ascending: false })
      .limit(200),
    supabase.from("payouts").select("id, amount_cents, note, paid_at").eq("tenant_id", tenant.id).eq("instructor_id", user.id).order("paid_at", { ascending: false }),
  ]);
  const me = ((balances ?? []) as Balance[]).find((b) => b.instructor_id === user.id);
  const earned = Number(me?.earned_cents ?? 0);
  const paid = Number(me?.paid_cents ?? 0);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <Link href="/instructor" className="text-sm text-slate-500 hover:underline">← Panel del instructor</Link>
      <h1 className="mt-2 text-2xl font-bold">Mis ventas</h1>
      {sp.ok && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Correo guardado.</p>}
      {typeof sp.error === "string" && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <div className="card"><p className="text-sm text-slate-500">Ganado en total</p><p className="mt-1 text-2xl font-bold">{formatPrice(earned)}</p><p className="text-xs text-slate-500">{me?.sales ?? 0} ventas</p></div>
        <div className="card"><p className="text-sm text-slate-500">Ya te pagamos</p><p className="mt-1 text-2xl font-bold">{formatPrice(paid)}</p></div>
        <div className="card border-brand-600/40"><p className="text-sm text-slate-500">Por cobrar</p><p className="mt-1 text-2xl font-bold text-brand-700">{formatPrice(Math.max(0, earned - paid))}</p></div>
      </div>

      <form action={savePayoutEmail} className="card mt-6 flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <label className="label">Correo de tu cuenta PayPal (para recibir tus pagos)</label>
          <input className="input" type="email" name="payout_email" defaultValue={me?.payout_email ?? ""} placeholder="tucorreo@ejemplo.com" />
        </div>
        <button className="btn">Guardar</button>
      </form>

      <h2 className="mt-10 text-xl font-bold">Ventas</h2>
      <div className="card mt-3 overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500"><tr><th className="p-3">Fecha</th><th className="p-3">Curso</th><th className="p-3 text-right">Precio</th><th className="p-3 text-right">Tu parte</th></tr></thead>
          <tbody>
            {(sales ?? []).map((s) => (
              <tr key={s.id} className="border-t border-slate-100">
                <td className="p-3">{s.completed_at ? new Date(s.completed_at).toLocaleDateString("es") : ""}</td>
                <td className="p-3">{s.course_title}{s.status === "refunded" && <span className="ml-2 rounded bg-red-50 px-1.5 text-xs text-red-700">Reembolsado</span>}</td>
                <td className="p-3 text-right">{formatPrice(s.amount_cents)}</td>
                <td className={`p-3 text-right font-semibold ${s.status === "refunded" ? "text-slate-400 line-through" : ""}`}>{formatPrice(s.instructor_cents)} <span className="font-normal text-slate-400">({s.instructor_share}%)</span></td>
              </tr>
            ))}
            {(sales ?? []).length === 0 && <tr><td colSpan={4} className="p-4 text-slate-500">Todavía no tienes ventas.</td></tr>}
          </tbody>
        </table>
      </div>

      <h2 className="mt-10 text-xl font-bold">Pagos recibidos</h2>
      <ul className="mt-3 space-y-2 text-sm">
        {(payouts ?? []).map((p) => (
          <li key={p.id} className="card flex justify-between gap-3"><span>{new Date(p.paid_at).toLocaleDateString("es")} {p.note && <span className="text-slate-500">· {p.note}</span>}</span><strong>{formatPrice(p.amount_cents)}</strong></li>
        ))}
        {(payouts ?? []).length === 0 && <li className="text-slate-500">Aún no hay pagos registrados.</li>}
      </ul>
    </div>
  );
}
