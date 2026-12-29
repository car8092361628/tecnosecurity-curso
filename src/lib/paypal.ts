// PayPal Orders v2 desde el servidor. El botón de PayPal también ofrece pagar con tarjeta (Visa, Mastercard...).
// Variables: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_ENV (sandbox | live), NEXT_PUBLIC_PAYPAL_CLIENT_ID, PAYPAL_WEBHOOK_ID.

import { DATE_LOCALE, type Lang } from "@/i18n/config";
import { translate } from "@/i18n/server";
import type { SupabaseClient } from "@supabase/supabase-js";

export function isPayPalConfigured() {
  return Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET && process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

const baseUrl = () => (process.env.PAYPAL_ENV === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");

export const formatPrice = (cents: number, currency = "USD", lang: Lang = "es") =>
  cents === 0 ? translate(lang, "Gratis") : new Intl.NumberFormat(DATE_LOCALE[lang], { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(cents / 100) + (currency === "USD" ? " USD" : "");

const toValue = (cents: number) => (cents / 100).toFixed(2);
export const toCents = (value: string) => Math.round(Number.parseFloat(value) * 100);

async function accessToken() {
  const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString("base64");
  const res = await fetch(`${baseUrl()}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`PayPal token ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function call<T>(path: string, init: { method: string; body?: unknown; requestId?: string }) {
  const token = await accessToken();
  const res = await fetch(`${baseUrl()}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.requestId ? { "PayPal-Request-Id": init.requestId } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

export async function createPayPalOrder(opts: { amountCents: number; currency: string; description: string; customId: string; brand: string }) {
  return call<{ id: string }>("/v2/checkout/orders", {
    method: "POST",
    body: {
      intent: "CAPTURE",
      purchase_units: [
        {
          custom_id: opts.customId,
          description: opts.description.slice(0, 127),
          amount: { currency_code: opts.currency, value: toValue(opts.amountCents) },
        },
      ],
      application_context: { brand_name: opts.brand.slice(0, 127), shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" },
    },
  });
}

export type Capture = { id: string; status: string; amount: { currency_code: string; value: string }; custom_id?: string };
type OrderResponse = { id: string; status: string; purchase_units?: { custom_id?: string; payments?: { captures?: Capture[]; refunds?: Refund[] } }[] };
type Refund = { id: string; status: string; amount: { currency_code: string; value: string } };

export async function capturePayPalOrder(orderId: string) {
  return call<OrderResponse>(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, { method: "POST", body: {}, requestId: `capture-${orderId}` });
}

export async function getPayPalOrder(orderId: string) {
  return call<OrderResponse>(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, { method: "GET" });
}

export function firstCapture(order: OrderResponse) {
  const unit = order.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  return capture ? { ...capture, custom_id: capture.custom_id ?? unit?.custom_id } : null;
}

/** Orden a la que pertenece una captura (para avisos de una captura que aún no conocemos). */
export async function orderOfCapture(captureId: string) {
  const { ok, status, data } = await call<{ supplementary_data?: { related_ids?: { order_id?: string } }; links?: { rel: string; href: string }[] }>(
    `/v2/payments/captures/${encodeURIComponent(captureId)}`,
    { method: "GET" },
  );
  if (!ok && status !== 404) throw new Error(`PayPal capture ${status}`);
  const up = data.links?.find((l) => l.rel === "up" && l.href.includes("/checkout/orders/"))?.href.split("/").pop();
  return data.supplementary_data?.related_ids?.order_id ?? up ?? null;
}

/** Comprueba con PayPal que un aviso (webhook) es auténtico. */
export async function verifyWebhook(headers: Headers, event: unknown) {
  if (!process.env.PAYPAL_WEBHOOK_ID) return false;
  const { ok, data } = await call<{ verification_status?: string }>("/v1/notifications/verify-webhook-signature", {
    method: "POST",
    body: {
      auth_algo: headers.get("paypal-auth-algo"),
      cert_url: headers.get("paypal-cert-url"),
      transmission_id: headers.get("paypal-transmission-id"),
      transmission_sig: headers.get("paypal-transmission-sig"),
      transmission_time: headers.get("paypal-transmission-time"),
      webhook_id: process.env.PAYPAL_WEBHOOK_ID,
      webhook_event: event,
    },
  });
  return ok && data.verification_status === "SUCCESS";
}

export const PAYMENT_FIELDS = "id, provider_order_id, status, amount_cents, currency, created_at";
export type PaymentRow = { id: string; provider_order_id: string; status: string; amount_cents: number; currency: string; created_at: string };

const CHARGED = new Set(["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"]);

/**
 * Registra un cobro de PayPal. La base comprueba el monto, marca el pago, reparte la comisión, gasta el cupón e
 * inscribe al alumno en una sola operación: queda todo o nada. Es seguro llamarlo varias veces.
 * Devuelve el estado final del pago ("completed", "refunded", "failed", "amount") o "pending" si no se ha cobrado.
 */
export async function fulfillPayment(admin: SupabaseClient, paymentId: string, capture: Capture): Promise<string> {
  if (!CHARGED.has(capture.status)) return "pending";
  const { data, error } = await admin.rpc("complete_payment", {
    p_payment: paymentId,
    p_capture: capture.id,
    p_currency: capture.amount.currency_code,
    p_amount_cents: toCents(capture.amount.value),
  });
  if (error) throw new Error(`complete_payment: ${error.message}`);
  if (data === "amount") console.error(`payment ${paymentId}: el cobro ${capture.id} no coincide con el precio`);
  return data as string;
}

/** Anota el total devuelto hasta ahora (null = todo). Un reembolso parcial no quita la inscripción. */
export async function refundPayment(admin: SupabaseClient, paymentId: string, totalCents: number | null): Promise<string> {
  const { data, error } = await admin.rpc("refund_payment", { p_payment: paymentId, p_total_refunded_cents: totalCents });
  if (error) throw new Error(`refund_payment: ${error.message}`);
  return data as string;
}

/**
 * Pone un pago al día con lo que PayPal dice ahora mismo de su orden: cobro y reembolsos.
 * "none" = la orden no tiene ningún cobro. Lanza un error si PayPal o la base no responden, para reintentar.
 */
export async function syncPayment(admin: SupabaseClient, payment: Pick<PaymentRow, "id" | "provider_order_id">) {
  const { ok, status, data } = await getPayPalOrder(payment.provider_order_id);
  if (status === 404) return { status: "none", expired: true, order: null };
  if (!ok) throw new Error(`PayPal order ${status}`);
  const capture = firstCapture(data);
  if (!capture) return { status: "none", expired: false, order: data };
  let result = await fulfillPayment(admin, payment.id, capture);
  if (result === "completed" && capture.status !== "COMPLETED") {
    const refunds = (data.purchase_units?.[0]?.payments?.refunds ?? []).filter((r) => r.status === "COMPLETED");
    const total = refunds.reduce((sum, r) => sum + toCents(r.amount.value), 0);
    result = await refundPayment(admin, payment.id, capture.status === "REFUNDED" ? null : total);
  }
  return { status: result, expired: false, order: data };
}
