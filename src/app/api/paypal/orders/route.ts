import { getT } from "@/i18n/server";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPayPalOrder, isPayPalConfigured, syncOrder } from "@/lib/paypal";
import { findCoupon, priceLines, totalCents, type Coupon } from "@/lib/coupons";
import { requestedCourses, saleContextAll } from "@/lib/course-sale";

/**
 * Crea la orden de PayPal para un curso o para varios (carrito). Los precios (y el descuento del cupón) salen de la
 * base de datos, nunca del navegador. Cada curso queda en su propia fila de payments, todas con la misma orden.
 */
export async function POST(request: Request) {
  const { t, tr } = await getT();
  if (!isPayPalConfigured()) return NextResponse.json({ error: t("Los pagos todavía no están configurados.") }, { status: 503 });
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; courseIds?: string[]; couponCode?: string };
  const ctx = await saleContextAll(requestedCourses(body));
  if ("error" in ctx) return NextResponse.json({ error: tr(ctx.error ?? "") }, { status: ctx.status });
  const { user, tenant, courses } = ctx;
  const admin = createAdminClient();

  let coupon: Coupon | null = null;
  if (body.couponCode) {
    const found = await findCoupon(admin, tenant.id, courses.map((c) => c.id), body.couponCode);
    if ("error" in found) return NextResponse.json({ error: tr(found.error ?? "") }, { status: 400 });
    coupon = found.coupon;
  }
  const lines = priceLines(courses, coupon);
  if (totalCents(lines) === 0) {
    const error = courses.length > 1 ? t("Con este cupón los cursos son gratis: usa el botón de inscripción gratis.") : t("Con este cupón el curso es gratis: usa el botón de inscripción gratis.");
    return NextResponse.json({ error }, { status: 400 });
  }
  const currency = courses[0].currency;

  // Una sola orden abierta por alumno y curso: si ya hay una con alguno de estos cursos, se reutiliza, se cierra o se confirma.
  const openOrders = async () => {
    const { data: mine, error } = await admin.from("payments").select("provider_order_id").eq("user_id", user.id).in("course_id", courses.map((c) => c.id)).eq("provider", "paypal").eq("status", "created");
    if (error) throw new Error(error.message);
    const ids = [...new Set(mine.map((p) => p.provider_order_id as string))];
    if (!ids.length) return [];
    const { data: rows, error: rowsError } = await admin.from("payments").select("provider_order_id, course_id, amount_cents, currency, coupon_id").in("provider_order_id", ids);
    if (rowsError) throw new Error(rowsError.message);
    return ids.map((id) => {
      const saved = rows.filter((r) => r.provider_order_id === id);
      const same =
        saved.length === lines.length &&
        lines.every((l) => saved.some((r) => r.course_id === l.course.id && r.amount_cents === l.finalCents && r.currency === currency && r.coupon_id === l.couponId));
      return { id, same };
    });
  };
  try {
    let reuse: string | null = null;
    for (const open of await openOrders()) {
      const { status: paid, order } = await syncOrder(admin, open.id);
      if (paid === "completed") return NextResponse.json({ error: t("Ya recibimos tu pago. Recarga la página para entrar al curso.") }, { status: 409 });
      if (paid === "pending") return NextResponse.json({ error: t("Tu pago está en revisión en PayPal. Te inscribiremos apenas se confirme.") }, { status: 409 });
      if (open.same && order && ["CREATED", "APPROVED", "PAYER_ACTION_REQUIRED"].includes(order.status)) reuse = open.id;
      else {
        const { error } = await admin.from("payments").update({ status: "cancelled" }).eq("provider_order_id", open.id).eq("status", "created");
        if (error) throw new Error(error.message);
      }
    }
    if (reuse) return NextResponse.json({ id: reuse });
  } catch (e) {
    console.error("open order check failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: t("PayPal no respondió. Intenta de nuevo en un momento.") }, { status: 502 });
  }

  const { ok, data, status } = await createPayPalOrder({
    items: lines.map((l) => ({ title: l.course.title, cents: l.finalCents })),
    currency,
    description: courses.length > 1 ? t("{n} cursos", { n: courses.length }) : courses[0].title,
    customId: courses.length > 1 ? user.id : `${user.id}:${courses[0].id}`,
    brand: tenant.name,
  });
  if (!ok || !data.id) {
    console.error("PayPal create order failed", status, data);
    return NextResponse.json({ error: t("PayPal no respondió. Intenta de nuevo en un momento.") }, { status: 502 });
  }
  const { error } = await admin.from("payments").insert(
    lines.map(({ course, finalCents, discountCents, couponId }) => ({
      tenant_id: course.tenant_id,
      course_id: course.id,
      course_title: course.title,
      user_id: user.id,
      provider_order_id: data.id,
      amount_cents: finalCents,
      currency,
      coupon_id: couponId,
      list_price_cents: couponId ? course.price_cents : null,
      discount_cents: discountCents,
    })),
  );
  // Otra pestaña abrió su orden al mismo tiempo: se usa esa y la nueva queda sin registrar, así que no se puede cobrar.
  if (error?.code === "23505") {
    const same = (await openOrders().catch(() => [])).find((o) => o.same);
    if (same) return NextResponse.json({ id: same.id });
  }
  if (error) {
    console.error("payments insert failed", error.message);
    return NextResponse.json({ error: t("No se pudo registrar la compra.") }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}
