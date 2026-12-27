import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fulfillPayment, isPayPalConfigured, verifyWebhook, type Capture } from "@/lib/paypal";

type WebhookEvent = {
  event_type?: string;
  resource?: Capture & {
    supplementary_data?: { related_ids?: { order_id?: string } };
    links?: { rel: string; href: string }[];
  };
};

/**
 * Avisos de PayPal: confirma pagos que quedaron pendientes y quita la inscripción si hay reembolso o contracargo.
 * En PayPal suscribe: PAYMENT.CAPTURE.COMPLETED, PAYMENT.CAPTURE.REFUNDED y PAYMENT.CAPTURE.REVERSED.
 */
export async function POST(request: Request) {
  if (!isPayPalConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  const event = (await request.json().catch(() => null)) as WebhookEvent | null;
  if (!event || !(await verifyWebhook(request.headers, event))) return NextResponse.json({ ok: false }, { status: 400 });
  const admin = createAdminClient();
  const r = event.resource;

  if (event.event_type === "PAYMENT.CAPTURE.COMPLETED" && r?.supplementary_data?.related_ids?.order_id) {
    const { data: payment } = await admin
      .from("payments")
      .select("id, tenant_id, course_id, user_id, status, amount_cents, currency")
      .eq("provider_order_id", r.supplementary_data.related_ids.order_id)
      .maybeSingle();
    if (payment) await fulfillPayment(admin, payment, r);
  }

  if (event.event_type === "PAYMENT.CAPTURE.REFUNDED" || event.event_type === "PAYMENT.CAPTURE.REVERSED") {
    // En un reembolso el recurso es el reembolso; el enlace "up" apunta a la captura original.
    const captureId = event.event_type === "PAYMENT.CAPTURE.REVERSED" ? r?.id : r?.links?.find((l) => l.rel === "up")?.href.split("/").pop();
    if (captureId) {
      const { data: payment } = await admin.from("payments").select("id, user_id, course_id").eq("provider_capture_id", captureId).maybeSingle();
      if (payment) {
        await admin.from("payments").update({ status: "refunded", refunded_at: new Date().toISOString() }).eq("id", payment.id);
        if (payment.user_id && payment.course_id) await admin.from("enrollments").delete().eq("user_id", payment.user_id).eq("course_id", payment.course_id);
      }
    }
  }
  return NextResponse.json({ ok: true });
}
