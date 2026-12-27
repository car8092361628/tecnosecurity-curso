import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPayPalOrder, isPayPalConfigured } from "@/lib/paypal";

/** Crea la orden de PayPal. El precio sale de la base de datos, nunca del navegador. */
export async function POST(request: Request) {
  if (!isPayPalConfigured()) return NextResponse.json({ error: "Los pagos todavía no están configurados." }, { status: 503 });
  const { supabase, user, tenant } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Inicia sesión para comprar." }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { courseId?: string };
  const { data: course } = await supabase
    .from("courses")
    .select("id, title, price_cents, currency, published, tenant_id")
    .eq("id", String(body.courseId ?? ""))
    .eq("tenant_id", tenant.id)
    .maybeSingle();
  if (!course || !course.published || course.price_cents <= 0) return NextResponse.json({ error: "Este curso no está a la venta." }, { status: 400 });
  const { data: enrolled } = await supabase.from("enrollments").select("course_id").eq("course_id", course.id).eq("user_id", user.id).maybeSingle();
  if (enrolled) return NextResponse.json({ error: "Ya estás inscrito en este curso." }, { status: 409 });

  const { ok, data, status } = await createPayPalOrder({
    amountCents: course.price_cents,
    currency: course.currency,
    description: course.title,
    customId: `${user.id}:${course.id}`,
    brand: tenant.name,
  });
  if (!ok || !data.id) {
    console.error("PayPal create order failed", status, data);
    return NextResponse.json({ error: "PayPal no respondió. Intenta de nuevo en un momento." }, { status: 502 });
  }
  const { error } = await createAdminClient().from("payments").insert({
    tenant_id: course.tenant_id,
    course_id: course.id,
    course_title: course.title,
    user_id: user.id,
    provider_order_id: data.id,
    amount_cents: course.price_cents,
    currency: course.currency,
  });
  if (error) {
    console.error("payments insert failed", error.message);
    return NextResponse.json({ error: "No se pudo registrar la compra." }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}
