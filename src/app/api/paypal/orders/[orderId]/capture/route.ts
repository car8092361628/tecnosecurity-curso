import { getT } from "@/i18n/server";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { capturePayPalOrder, firstCapture, fulfillPayment, isPayPalConfigured, syncPayment } from "@/lib/paypal";

/** Cobra la orden aprobada por el alumno y, si PayPal confirma el pago, lo inscribe. */
export async function POST(_request: Request, ctx: RouteContext<"/api/paypal/orders/[orderId]/capture">) {
  const { t } = await getT();
  if (!isPayPalConfigured()) return NextResponse.json({ error: t("Los pagos todavía no están configurados.") }, { status: 503 });
  const { orderId } = await ctx.params;
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: t("Inicia sesión.") }, { status: 401 });

  const admin = createAdminClient();
  const { data: payment, error } = await admin
    .from("payments")
    .select("id, course_id, user_id, status, courses(slug)")
    .eq("provider_order_id", orderId)
    .maybeSingle();
  if (error) console.error("payment lookup failed", error.message);
  if (!payment || payment.user_id !== user.id) return NextResponse.json({ error: t("Compra no encontrada.") }, { status: 404 });
  const slug = (Array.isArray(payment.courses) ? payment.courses[0] : payment.courses)?.slug as string | undefined;
  const done = () => NextResponse.json({ ok: true, redirect: slug ? `/cursos/${slug}?msg=${encodeURIComponent(t("¡Pago recibido! Ya estás inscrito."))}` : "/mi-cuenta" });
  if (payment.status === "completed") return done();
  if (payment.status !== "created") return NextResponse.json({ error: t("Esta orden ya no es válida. Recarga la página e inténtalo de nuevo.") }, { status: 409 });

  try {
    // Antes de cobrar: si ya tiene el curso (otra pestaña, un cupón o su empresa lo inscribió), no se cobra.
    const { data: enrolled, error: enrolledError } = await admin.from("enrollments").select("course_id").eq("user_id", user.id).eq("course_id", payment.course_id ?? "").maybeSingle();
    if (enrolledError) throw new Error(enrolledError.message);
    if (enrolled) {
      const { data: now } = await admin.from("payments").select("status").eq("id", payment.id).single();
      if (now?.status === "completed") return done();
      return NextResponse.json({ error: t("Ya estás inscrito en este curso. No se te cobró.") }, { status: 409 });
    }

    const { ok, data } = await capturePayPalOrder(orderId);
    const capture = ok ? firstCapture(data) : null;
    // Si ya se había cobrado (por ejemplo, doble clic), se consulta la orden.
    const status = capture ? await fulfillPayment(admin, payment.id, capture) : (await syncPayment(admin, { id: payment.id, provider_order_id: orderId })).status;
    if (status === "completed") return done();
    if (status === "none") return NextResponse.json({ error: t("PayPal no confirmó el pago. No se te cobró.") }, { status: 402 });
    if (status === "pending") return NextResponse.json({ error: t("Tu pago está en revisión en PayPal. Te inscribiremos apenas se confirme.") }, { status: 202 });
  } catch (e) {
    // El aviso de PayPal y la conciliación diaria lo vuelven a intentar.
    console.error("paypal capture failed", payment.id, e instanceof Error ? e.message : e);
  }
  return NextResponse.json({ error: t("Hubo un problema al confirmar el pago. Escríbenos y lo revisamos.") }, { status: 500 });
}
