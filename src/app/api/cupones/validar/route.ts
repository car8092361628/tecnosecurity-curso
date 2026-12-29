import { getT } from "@/i18n/server";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { discountLabel, findCoupon, priceLines, totalCents } from "@/lib/coupons";
import { requestedCourses, saleContextAll } from "@/lib/course-sale";
import { formatPrice } from "@/lib/paypal";

/** Revisa un cupón y devuelve el precio con descuento de la compra (no lo gasta). */
export async function POST(request: Request) {
  const { lang, tr } = await getT();
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; courseIds?: string[]; code?: string };
  const ctx = await saleContextAll(requestedCourses(body));
  if ("error" in ctx) return NextResponse.json({ error: tr(ctx.error ?? "") }, { status: ctx.status });
  const found = await findCoupon(createAdminClient(), ctx.tenant.id, ctx.courses.map((c) => c.id), body.code);
  if ("error" in found) return NextResponse.json({ error: tr(found.error ?? "") }, { status: 404 });
  const finalCents = totalCents(priceLines(ctx.courses, found.coupon));
  const currency = ctx.courses[0].currency;
  return NextResponse.json({
    code: found.coupon.code,
    label: discountLabel(found.coupon, currency, lang),
    finalCents,
    finalLabel: formatPrice(finalCents, currency, lang),
  });
}
