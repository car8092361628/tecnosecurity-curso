import { getT } from "@/i18n/server";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { capturePayPalOrder, firstCapture, fulfillOrder, isPayPalConfigured, syncOrder } from "@/lib/paypal";
import { removeFromCart } from "@/lib/cart";

/** Cobra la orden aprobada por el alumno y, si PayPal confirma el pago, lo inscribe en todos sus cursos. */
export async function POST(_request: Request, ctx: RouteContext<"/api/paypal/orders/[orderId]/capture">) {
  const { t } = await getT();
  if (!isPayPalConfigured()) return NextResponse.json({ error: t("Los pagos todavía no están configurados.") }, { status: 503 });
  const { orderId } = await ctx.params;
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: t("Inicia sesión.") }, { status: 401 });

  const admin = createAdminClient();
  const { data: payments, error } = await admin
    .from("payments")
    .select("course_id, user_id, status, courses(slug)")
    .eq("provider_order_id", orderId);
  if (error) console.error("payment lookup failed", error.message);
  if (!payments?.length || payments.some((p) => p.user_id !== user.id)) return NextResponse.json({ error: t("Compra no encontrada.") }, { status: 404 });
  const courseIds = payments.flatMap((p) => (p.course_id as string | null) ?? []);
  const first = payments[0].courses as unknown as { slug: string } | { slug: string }[] | null;
  const slug = (Array.isArray(first) ? first[0] : first)?.slug;
  const done = async () => {
    await removeFromCart(courseIds);
    const redirect = payments.length > 1 ? "/carrito?listo=1" : slug ? `/cursos/${slug}?msg=${encodeURIComponent(t("¡Pago recibido! Ya estás inscrito."))}` : "/mi-cuenta";
    return NextResponse.json({ ok: true, redirect });
  };
  if (payments.some((p) => p.status === "completed")) return done();
  if (payments.some((p) => p.status !== "created")) return NextResponse.json({ error: t("Esta orden ya no es válida. Recarga la página e inténtalo de nuevo.") }, { status: 409 });

  try {
    // Antes de cobrar: si ya tiene alguno de los cursos (otra pestaña, un cupón o su empresa lo inscribió), no se cobra.
    const { data: enrolled, error: enrolledError } = await admin.from("enrollments").select("course_id").eq("user_id", user.id).in("course_id", courseIds).limit(1);
    if (enrolledError) throw new Error(enrolledError.message);
    if (enrolled.length) {
      const { data: now } = await admin.from("payments").select("id").eq("provider_order_id", orderId).eq("status", "completed").limit(1);
      if (now?.length) return done();
      return NextResponse.json({ error: payments.length > 1 ? t("Ya tienes uno de estos cursos. No se te cobró. Recarga la página para ver tu carrito al día.") : t("Ya estás inscrito en este curso. No se te cobró.") }, { status: 409 });
    }

    const { ok, data } = await capturePayPalOrder(orderId);
    const capture = ok ? firstCapture(data) : null;
    // Si ya se había cobrado (por ejemplo, doble clic), se consulta la orden.
    const status = capture ? await fulfillOrder(admin, orderId, capture) : (await syncOrder(admin, orderId)).status;
    if (status === "completed") return done();
    if (status === "none") return NextResponse.json({ error: t("PayPal no confirmó el pago. No se te cobró.") }, { status: 402 });
    if (status === "pending") return NextResponse.json({ error: t("Tu pago está en revisión en PayPal. Te inscribiremos apenas se confirme.") }, { status: 202 });
  } catch (e) {
    // El aviso de PayPal y la conciliación diaria lo vuelven a intentar.
    console.error("paypal capture failed", orderId, e instanceof Error ? e.message : e);
  }
  return NextResponse.json({ error: t("Hubo un problema al confirmar el pago. Escríbenos y lo revisamos.") }, { status: 500 });
}
