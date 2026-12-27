import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { capturePayPalOrder, firstCapture, fulfillPayment, getPayPalOrder, isPayPalConfigured } from "@/lib/paypal";

/** Cobra la orden aprobada por el alumno y, si PayPal confirma el pago, lo inscribe. */
export async function POST(_request: Request, ctx: RouteContext<"/api/paypal/orders/[orderId]/capture">) {
  if (!isPayPalConfigured()) return NextResponse.json({ error: "Los pagos todavía no están configurados." }, { status: 503 });
  const { orderId } = await ctx.params;
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión." }, { status: 401 });

  const admin = createAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("id, tenant_id, course_id, user_id, status, amount_cents, currency, courses(slug)")
    .eq("provider_order_id", orderId)
    .maybeSingle();
  if (!payment || payment.user_id !== user.id) return NextResponse.json({ error: "Compra no encontrada." }, { status: 404 });
  const slug = (Array.isArray(payment.courses) ? payment.courses[0] : payment.courses)?.slug as string | undefined;
  const done = () => NextResponse.json({ ok: true, redirect: slug ? `/cursos/${slug}?msg=${encodeURIComponent("¡Pago recibido! Ya estás inscrito.")}` : "/mi-cuenta" });
  if (payment.status === "completed") return done();

  let { ok, data } = await capturePayPalOrder(orderId);
  // Si ya se había cobrado (por ejemplo, doble clic), se consulta la orden.
  if (!ok) ({ ok, data } = await getPayPalOrder(orderId));
  const capture = ok ? firstCapture(data) : null;
  if (!capture) return NextResponse.json({ error: "PayPal no confirmó el pago. No se te cobró." }, { status: 402 });

  const result = await fulfillPayment(admin, payment, capture);
  if (result.ok) return done();
  if (result.reason === "pending") return NextResponse.json({ error: "Tu pago está en revisión en PayPal. Te inscribiremos apenas se confirme." }, { status: 202 });
  return NextResponse.json({ error: "Hubo un problema al confirmar el pago. Escríbenos y lo revisamos." }, { status: 500 });
}
