import { getT } from "@/i18n/server";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { findCoupon, priceLines, totalCents } from "@/lib/coupons";
import { requestedCourses, saleContextAll } from "@/lib/course-sale";
import { removeFromCart } from "@/lib/cart";

/** Inscripción gratis con un cupón que cubre todo el precio de la compra (un curso o el carrito). */
export async function POST(request: Request) {
  const { t, tr } = await getT();
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; courseIds?: string[]; code?: string };
  const ctx = await saleContextAll(requestedCourses(body));
  if ("error" in ctx) return NextResponse.json({ error: tr(ctx.error ?? "") }, { status: ctx.status });
  const { user, courses } = ctx;
  const admin = createAdminClient();
  const found = await findCoupon(admin, ctx.tenant.id, courses.map((c) => c.id), body.code);
  if ("error" in found) return NextResponse.json({ error: tr(found.error ?? "") }, { status: 404 });
  const lines = priceLines(courses, found.coupon);
  if (totalCents(lines) > 0) return NextResponse.json({ error: t("Este cupón no cubre todo el precio; paga el resto con PayPal.") }, { status: 400 });

  const orderId = `cupon-${randomUUID()}`;
  for (const { course, discountCents } of lines) {
    const { data: redeemed } = await admin.rpc("redeem_coupon", { p_coupon: found.coupon.id });
    if (!redeemed) return NextResponse.json({ error: t("Ese cupón ya se usó todas las veces permitidas.") }, { status: 409 });

    const { error } = await admin.from("enrollments").upsert({ user_id: user.id, course_id: course.id, tenant_id: course.tenant_id }, { ignoreDuplicates: true });
    if (error) {
      console.error("coupon enrollment failed", error.message);
      return NextResponse.json({ error: t("No se pudo completar la inscripción. Escríbenos y lo revisamos.") }, { status: 500 });
    }
    // Queda registrado en Ventas como compra de 0 con el cupón usado.
    await admin.from("payments").insert({
      tenant_id: course.tenant_id,
      course_id: course.id,
      course_title: course.title,
      user_id: user.id,
      provider: "cupon",
      provider_order_id: orderId,
      status: "completed",
      amount_cents: 0,
      currency: course.currency,
      coupon_id: found.coupon.id,
      list_price_cents: course.price_cents,
      discount_cents: discountCents,
      completed_at: new Date().toISOString(),
    });
  }
  await removeFromCart(courses.map((c) => c.id));
  const redirect = courses.length > 1 ? "/carrito?listo=1" : `/cursos/${courses[0].slug}?msg=${encodeURIComponent(t("¡Listo! Ya estás inscrito con tu cupón."))}`;
  return NextResponse.json({ ok: true, redirect });
}
