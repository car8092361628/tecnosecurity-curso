import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPayPalConfigured, orderOfCapture, refundPayment, syncPayment, toCents, verifyWebhook, type Capture } from "@/lib/paypal";

type WebhookEvent = {
  event_type?: string;
  resource?: Partial<Capture> & {
    supplementary_data?: { related_ids?: { order_id?: string } };
    seller_payable_breakdown?: { total_refunded_amount?: { value: string } };
    links?: { rel: string; href: string }[];
  };
};

/**
 * Avisos de PayPal: confirma pagos que quedaron pendientes y registra reembolsos (totales o parciales) y contracargos.
 * El aviso solo dice qué pago mirar: el estado se consulta a PayPal, así un aviso viejo o repetido no devuelve el acceso.
 * Si algo falla se responde 500 y PayPal lo reintenta.
 * En PayPal suscribe: PAYMENT.CAPTURE.COMPLETED, PAYMENT.CAPTURE.REFUNDED y PAYMENT.CAPTURE.REVERSED.
 */
export async function POST(request: Request) {
  if (!isPayPalConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  const event = (await request.json().catch(() => null)) as WebhookEvent | null;
  if (!event || !(await verifyWebhook(request.headers, event))) return NextResponse.json({ ok: false }, { status: 400 });
  const type = event.event_type;
  const r = event.resource;
  if (!r || (type !== "PAYMENT.CAPTURE.COMPLETED" && type !== "PAYMENT.CAPTURE.REFUNDED" && type !== "PAYMENT.CAPTURE.REVERSED")) return NextResponse.json({ ok: true });

  try {
    const admin = createAdminClient();
    // En un reembolso el recurso es el reembolso; el enlace "up" apunta a la captura original.
    const captureId = r.links?.find((l) => l.rel === "up" && l.href.includes("/captures/"))?.href.split("/").pop() ?? r.id;
    const find = async (column: "provider_order_id" | "provider_capture_id", value: string) => {
      const { data, error } = await admin.from("payments").select("id, provider_order_id").eq(column, value).maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    };
    let orderId = r.supplementary_data?.related_ids?.order_id ?? null;
    let payment = orderId ? await find("provider_order_id", orderId) : captureId ? await find("provider_capture_id", captureId) : null;
    if (!payment && !orderId && captureId) {
      orderId = await orderOfCapture(captureId);
      payment = orderId ? await find("provider_order_id", orderId) : null;
    }
    // Un cobro que no es de esta plataforma: no hay nada que hacer.
    if (!payment) return NextResponse.json({ ok: true });

    await syncPayment(admin, payment);
    if (type === "PAYMENT.CAPTURE.REVERSED") await refundPayment(admin, payment.id, null);
    const total = r.seller_payable_breakdown?.total_refunded_amount?.value;
    if (type === "PAYMENT.CAPTURE.REFUNDED" && total) await refundPayment(admin, payment.id, toCents(total));
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("paypal webhook failed", type, e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
