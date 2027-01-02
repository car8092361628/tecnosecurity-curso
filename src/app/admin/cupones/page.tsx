import { requireSuperAdmin } from "@/lib/auth";
import { COUPON_FIELDS, discountLabel, type Coupon } from "@/lib/coupons";
import { createCoupon, deleteCoupon, setCouponActive } from "./actions";

export const metadata = { title: "Cupones" };

type Row = Coupon & { note: string; created_at: string };

function status(c: Row) {
  if (!c.active) return { text: "Pausado", cls: "bg-slate-100 text-slate-600" };
  if (c.expires_at && new Date(c.expires_at) < new Date()) return { text: "Vencido", cls: "bg-amber-50 text-amber-800" };
  if (c.max_uses !== null && c.uses >= c.max_uses) return { text: "Agotado", cls: "bg-amber-50 text-amber-800" };
  return { text: "Activo", cls: "bg-brand-50 text-brand-700" };
}

export default async function CouponsPage({ searchParams }: PageProps<"/admin/cupones">) {
  const { msg } = await searchParams;
  const { supabase, tenant } = await requireSuperAdmin("/admin/cupones");
  const [{ data, error }, { data: courses }] = await Promise.all([
    supabase.from("coupons").select(`${COUPON_FIELDS}, note, created_at`).eq("tenant_id", tenant.id).order("created_at", { ascending: false }),
    supabase.from("courses").select("id, title, price_cents").eq("tenant_id", tenant.id).gt("price_cents", 0).order("title"),
  ]);
  const coupons = (data ?? []) as Row[];
  const courseTitle = new Map((courses ?? []).map((c) => [c.id as string, c.title as string]));

  return (
    <div className="grid gap-8 md:grid-cols-[2fr_1fr]">
      <div>
        <h1 className="text-2xl font-bold">Cupones de descuento</h1>
        <p className="mt-1 text-sm text-slate-500">El alumno escribe el código al comprar. Si el cupón cubre todo el precio, se inscribe gratis sin pasar por PayPal.</p>
        {msg && <p className="mt-4 rounded-lg bg-brand-50 px-4 py-2 text-sm text-brand-700">{String(msg)}</p>}
        {error && <p className="mt-4 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-800">Falta ejecutar supabase/cupones.sql en Supabase para usar los cupones.</p>}
        <div className="mt-6 space-y-3">
          {coupons.map((c) => {
            const st = status(c);
            return (
              <div key={c.id} className="card flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-lg font-bold">{c.code} <span className={`ml-1 rounded px-2 py-0.5 align-middle font-sans text-xs font-semibold ${st.cls}`}>{st.text}</span></p>
                  <p className="text-sm text-slate-600">
                    {discountLabel(c)} · {c.course_id ? courseTitle.get(c.course_id) ?? "Curso" : "Todos los cursos"} · {c.uses}
                    {c.max_uses !== null ? ` de ${c.max_uses}` : ""} usos
                    {c.expires_at ? ` · vence ${new Date(c.expires_at).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Santo_Domingo" })}` : ""}
                  </p>
                  {c.note && <p className="text-xs text-slate-500">{c.note}</p>}
                </div>
                <div className="flex items-center gap-3">
                  <form action={setCouponActive}>
                    <input type="hidden" name="id" value={c.id} />
                    <input type="hidden" name="active" value={c.active ? "0" : "1"} />
                    <button className="btn-secondary">{c.active ? "Pausar" : "Activar"}</button>
                  </form>
                  <form action={deleteCoupon}>
                    <input type="hidden" name="id" value={c.id} />
                    <button className="text-sm text-red-600 hover:underline">Borrar</button>
                  </form>
                </div>
              </div>
            );
          })}
          {!error && coupons.length === 0 && <p className="text-sm text-slate-500">Todavía no hay cupones.</p>}
        </div>
      </div>

      <form action={createCoupon} className="card h-fit space-y-3">
        <h2 className="font-bold">Nuevo cupón</h2>
        <div><label className="label">Código</label><input className="input font-mono uppercase" name="code" required minLength={3} maxLength={30} placeholder="LANZAMIENTO20" pattern="[A-Za-z0-9_\-]{3,30}" /></div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label">Tipo</label>
            <select className="input" name="type" defaultValue="percent">
              <option value="percent">Porcentaje (%)</option>
              <option value="amount">Monto (USD)</option>
            </select>
          </div>
          <div><label className="label">Valor</label><input className="input" name="value" required inputMode="decimal" placeholder="20" /></div>
        </div>
        <div>
          <label className="label">Curso</label>
          <select className="input" name="course_id" defaultValue="">
            <option value="">Todos los cursos pagados</option>
            {(courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className="label">Límite de usos</label><input className="input" name="max_uses" type="number" min={1} placeholder="Sin límite" /></div>
          <div><label className="label">Vence el</label><input className="input" name="expires_at" type="date" /></div>
        </div>
        <div><label className="label">Nota interna (opcional)</label><input className="input" name="note" maxLength={200} placeholder="Para la campaña de enero" /></div>
        <button className="btn w-full">Crear cupón</button>
        <p className="text-xs text-slate-500">100% = curso gratis. Si el precio con descuento queda por debajo de 1 USD, también sale gratis.</p>
      </form>
    </div>
  );
}
