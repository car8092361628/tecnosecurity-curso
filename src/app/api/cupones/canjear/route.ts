import { getT } from "@/i18n/server";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyCoupon, findCoupon } from "@/lib/coupons";
import { saleContext } from "@/lib/course-sale";

/** Inscripción gratis con un cupón que cubre todo el precio. */
export async function POST(request: Request) {
  const { t, tr } = await getT();
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; code?: string };
  const ctx = await saleContext(body.courseId);
  if ("error" in ctx) return NextResponse.json({ error: tr(ctx.error ?? "") }, { status: ctx.status });
  const admin = createAdminClient();
  const found = await findCoupon(admin, ctx.tenant.id, ctx.course.id, body.code);
  if ("error" in found) return NextResponse.json({ error: tr(found.error ?? "") }, { status: 404 });
  const { finalCents, discountCents } = applyCoupon(ctx.course.price_cents, found.coupon);
  if (finalCents > 0) return NextResponse.json({ error: t("Este cupón no cubre todo el precio; paga el resto con PayPal.") }, { status: 400 });

  const { data: redeemed } = await admin.rpc("redeem_coupon", { p_coupon: found.coupon.id });
  if (!redeemed) return NextResponse.json({ error: t("Ese cupón ya se usó todas las veces permitidas.") }, { status: 409 });

  const { error } = await admin.from("enrollments").upsert(
    { user_id: ctx.user.id, course_id: ctx.course.id, tenant_id: ctx.course.tenant_id },
    { ignoreDuplicates: true },
  );
  if (error) {
    console.error("coupon enrollment failed", error.message);
    return NextResponse.json({ error: t("No se pudo completar la inscripción. Escríbenos y lo revisamos.") }, { status: 500 });
  }
  // Queda registrado en Ventas como compra de 0 con el cupón usado.
  await admin.from("payments").insert({
    tenant_id: ctx.course.tenant_id,
    course_id: ctx.course.id,
    course_title: ctx.course.title,
    user_id: ctx.user.id,
    provider: "cupon",
    provider_order_id: `cupon-${randomUUID()}`,
    status: "completed",
    amount_cents: 0,
    currency: ctx.course.currency,
    coupon_id: found.coupon.id,
    list_price_cents: ctx.course.price_cents,
    discount_cents: discountCents,
    completed_at: new Date().toISOString(),
  });
  return NextResponse.json({ ok: true, redirect: `/cursos/${ctx.course.slug}?msg=${encodeURIComponent(t("¡Listo! Ya estás inscrito con tu cupón."))}` });
}
