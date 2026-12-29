import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPayPalConfigured, syncOrder } from "@/lib/paypal";

export const maxDuration = 60;

const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * Conciliación diaria con PayPal (vercel.json): inscribe a quien pagó y no quedó inscrito, y aplica los
 * reembolsos cuyo aviso no llegó. Revisa primero lo que lleva más tiempo sin revisar.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!isPayPalConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  const admin = createAdminClient();
  const query = () => admin.from("payments").select("provider_order_id, status, created_at").eq("provider", "paypal").order("checked_at", { ascending: true, nullsFirst: true }).limit(50);
  const [open, paid] = await Promise.all([
    // Órdenes sin confirmar (también las reemplazadas por otra), salvo las que quizá se están pagando ahora.
    query().in("status", ["created", "cancelled"]).lt("created_at", ago(DAY / 24)).gt("created_at", ago(7 * DAY)),
    // PayPal permite reembolsar hasta 180 días después.
    query().eq("status", "completed").gt("completed_at", ago(180 * DAY)),
  ]);
  if (open.error || paid.error) {
    console.error("payments reconcile query failed", (open.error ?? paid.error)?.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  // Una compra de varios cursos tiene varias filas con la misma orden: se revisa una vez.
  const rows = [...new Map([...open.data, ...paid.data].map((p) => [p.provider_order_id as string, p])).values()];
  let changed = 0;
  let failed = 0;
  for (let i = 0; i < rows.length; i += 5) {
    await Promise.all(
      rows.slice(i, i + 5).map(async (p) => {
        try {
          const result = await syncOrder(admin, p.provider_order_id);
          // La orden venció o nadie la pagó en 3 días: se cierra para que no quede abierta.
          const stale = result.status === "none" && p.status === "created" && (result.expired || Date.parse(p.created_at) < Date.now() - 3 * DAY);
          if (stale) await admin.from("payments").update({ status: "cancelled" }).eq("provider_order_id", p.provider_order_id).eq("status", "created");
          if (result.status !== "none" && result.status !== "pending" && result.status !== p.status) {
            changed += 1;
            console.warn(`payments reconcile: ${p.provider_order_id} ${p.status} -> ${result.status}`);
          }
          await admin.from("payments").update({ checked_at: new Date().toISOString() }).eq("provider_order_id", p.provider_order_id);
        } catch (e) {
          failed += 1;
          console.error(`payments reconcile failed: ${p.provider_order_id}`, e instanceof Error ? e.message : e);
        }
      }),
    );
  }
  return NextResponse.json({ ok: failed === 0, reviewed: rows.length, changed, failed }, { status: failed ? 500 : 200 });
}
