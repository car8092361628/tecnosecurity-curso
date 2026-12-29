import { getT } from "@/i18n/server";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/auth";
import { applyCoupon, findCoupon } from "@/lib/coupons";
import { saleContext } from "@/lib/course-sale";
import { newTransferCode, TRANSFER, transferRequest, transferWhatsapp } from "@/lib/transfers";

/** Anota que el alumno quiere pagar por transferencia. No da acceso: eso ocurre cuando el administrador la confirma. */
export async function POST(request: Request) {
  const { t, tr } = await getT();
  const body = (await request.json().catch(() => ({}))) as { courseId?: string; couponCode?: string };
  const ctx = await saleContext(body.courseId);
  if ("error" in ctx) return NextResponse.json({ error: tr(ctx.error ?? "") }, { status: ctx.status });
  const { user, tenant, course } = ctx;
  const whatsapp = await transferWhatsapp((await getCurrentUser()).supabase, tenant.id);
  if (!whatsapp) return NextResponse.json({ error: t("El pago por transferencia no está disponible.") }, { status: 503 });
  const admin = createAdminClient();

  // El precio y el descuento salen de la base de datos, nunca del navegador.
  const price = { amount_cents: course.price_cents as number, currency: course.currency as string, coupon_id: null as string | null, list_price_cents: course.price_cents as number, discount_cents: 0 };
  if (body.couponCode) {
    const found = await findCoupon(admin, tenant.id, course.id, body.couponCode);
    if ("error" in found) return NextResponse.json({ error: tr(found.error ?? "") }, { status: 400 });
    const applied = applyCoupon(course.price_cents, found.coupon);
    if (applied.finalCents === 0) return NextResponse.json({ error: t("Con este cupón el curso es gratis: usa el botón de inscripción gratis.") }, { status: 400 });
    Object.assign(price, { amount_cents: applied.finalCents, discount_cents: applied.discountCents, coupon_id: found.coupon.id });
  }

  // Una sola solicitud abierta por alumno y curso: si ya existe se conserva su código y se actualiza el precio.
  const reuse = () =>
    admin
      .from("payments")
      .update({ ...price, course_title: course.title })
      .eq("user_id", user.id)
      .eq("course_id", course.id)
      .eq("provider", TRANSFER)
      .eq("status", "pending")
      .select("provider_order_id, course_title, amount_cents, currency")
      .maybeSingle();
  let { data: row, error } = await reuse();
  if (!row && !error) {
    ({ data: row, error } = await admin
      .from("payments")
      .insert({
        ...price,
        tenant_id: course.tenant_id,
        course_id: course.id,
        course_title: course.title,
        user_id: user.id,
        provider: TRANSFER,
        provider_order_id: newTransferCode(),
        status: "pending",
      })
      .select("provider_order_id, course_title, amount_cents, currency")
      .single());
    // Otra pestaña la creó al mismo tiempo.
    if (error?.code === "23505") ({ data: row, error } = await reuse());
  }
  if (error || !row) {
    console.error("transfer request failed", error?.message);
    return NextResponse.json({ error: t("No se pudo registrar la compra.") }, { status: 500 });
  }
  return NextResponse.json(transferRequest(whatsapp, row));
}
