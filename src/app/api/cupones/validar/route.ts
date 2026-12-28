import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { applyCoupon, discountLabel, findCoupon } from "@/lib/coupons";
import { saleContext } from "@/lib/course-sale";
import { formatPrice } from "@/lib/paypal";

/** Revisa un cupón y devuelve el precio con descuento (no lo gasta). */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; code?: string };
  const ctx = await saleContext(body.courseId);
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const found = await findCoupon(createAdminClient(), ctx.tenant.id, ctx.course.id, body.code);
  if ("error" in found) return NextResponse.json({ error: found.error }, { status: 404 });
  const { finalCents } = applyCoupon(ctx.course.price_cents, found.coupon);
  return NextResponse.json({
    code: found.coupon.code,
    label: discountLabel(found.coupon, ctx.course.currency),
    finalCents,
    finalLabel: finalCents === 0 ? "Gratis" : formatPrice(finalCents, ctx.course.currency),
  });
}
