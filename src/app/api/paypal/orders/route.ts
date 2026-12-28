import { getT } from "@/i18n/server";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPayPalOrder, isPayPalConfigured, syncPayment } from "@/lib/paypal";
import { applyCoupon, findCoupon } from "@/lib/coupons";
import { saleContext } from "@/lib/course-sale";

/** Crea la orden de PayPal. El precio (y el descuento del cupón) sale de la base de datos, nunca del navegador. */
export async function POST(request: Request) {
  const { t, tr } = await getT();
  if (!isPayPalConfigured()) return NextResponse.json({ error: t("Los pagos todavía no están configurados.") }, { status: 503 });
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; couponCode?: string };
  const ctx = await saleContext(body.courseId);
  if ("error" in ctx) return NextResponse.json({ error: tr(ctx.error ?? "") }, { status: ctx.status });
  const { user, tenant, course } = ctx;
  const admin = createAdminClient();

  let amountCents = course.price_cents;
  let couponId: string | null = null;
  let discountCents = 0;
  if (body.couponCode) {
    const found = await findCoupon(admin, tenant.id, course.id, body.couponCode);
    if ("error" in found) return NextResponse.json({ error: tr(found.error ?? "") }, { status: 400 });
    const applied = applyCoupon(course.price_cents, found.coupon);
    if (applied.finalCents === 0) return NextResponse.json({ error: t("Con este cupón el curso es gratis: usa el botón de inscripción gratis.") }, { status: 400 });
    amountCents = applied.finalCents;
    discountCents = applied.discountCents;
    couponId = found.coupon.id;
  }

  // Una sola orden abierta por alumno y curso: si ya hay una, se reutiliza, se cierra o se confirma.
  const openOrder = () => admin.from("payments").select("id, provider_order_id, amount_cents, currency").eq("user_id", user.id).eq("course_id", course.id).eq("status", "created").maybeSingle();
  const { data: open } = await openOrder();
  if (open) {
    try {
      const { status: paid, order } = await syncPayment(admin, open);
      if (paid === "completed") return NextResponse.json({ error: t("Ya recibimos tu pago. Recarga la página para entrar al curso.") }, { status: 409 });
      if (paid === "pending") return NextResponse.json({ error: t("Tu pago está en revisión en PayPal. Te inscribiremos apenas se confirme.") }, { status: 409 });
      const reusable = order && ["CREATED", "APPROVED", "PAYER_ACTION_REQUIRED"].includes(order.status);
      if (reusable && open.amount_cents === amountCents && open.currency === course.currency) return NextResponse.json({ id: open.provider_order_id });
      await admin.from("payments").update({ status: "cancelled" }).eq("id", open.id).eq("status", "created");
    } catch (e) {
      console.error("open order check failed", open.id, e instanceof Error ? e.message : e);
      return NextResponse.json({ error: t("PayPal no respondió. Intenta de nuevo en un momento.") }, { status: 502 });
    }
  }

  const { ok, data, status } = await createPayPalOrder({
    amountCents,
    currency: course.currency,
    description: course.title,
    customId: `${user.id}:${course.id}`,
    brand: tenant.name,
  });
  if (!ok || !data.id) {
    console.error("PayPal create order failed", status, data);
    return NextResponse.json({ error: t("PayPal no respondió. Intenta de nuevo en un momento.") }, { status: 502 });
  }
  const { error } = await admin.from("payments").insert({
    tenant_id: course.tenant_id,
    course_id: course.id,
    course_title: course.title,
    user_id: user.id,
    provider_order_id: data.id,
    amount_cents: amountCents,
    currency: course.currency,
    ...(couponId ? { coupon_id: couponId, list_price_cents: course.price_cents, discount_cents: discountCents } : {}),
  });
  // Otra pestaña abrió su orden al mismo tiempo: se usa esa y la nueva queda sin registrar, así que no se puede cobrar.
  if (error?.code === "23505") {
    const { data: other } = await openOrder();
    if (other && other.amount_cents === amountCents) return NextResponse.json({ id: other.provider_order_id });
  }
  if (error) {
    console.error("payments insert failed", error.message);
    return NextResponse.json({ error: t("No se pudo registrar la compra.") }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}
