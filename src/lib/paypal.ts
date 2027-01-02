// PayPal Orders v2 desde el servidor. El botón de PayPal también ofrece pagar con tarjeta (Visa, Mastercard...).
// Variables: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_ENV (sandbox | live), PAYPAL_WEBHOOK_ID.

import { DATE_LOCALE, type Lang } from "@/i18n/config";
import { translate } from "@/i18n/server";
import { isAdminClientConfigured } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

export function isPayPalConfigured() {
  return Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET && isAdminClientConfigured());
}

/** El Client ID no es secreto: el botón de PayPal lo necesita en el navegador. */
export const paypalButtonId = () => (isPayPalConfigured() ? process.env.PAYPAL_CLIENT_ID! : null);

// La copia de ensayo nunca cobra de verdad, aunque alguien le cargue PAYPAL_ENV=live.
const baseUrl = () => (process.env.PAYPAL_ENV === "live" && process.env.ENSAYO !== "1" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");

/** Un monto: 0 es "$0.00". Para el precio de un curso usa formatPrice. */
export const formatMoney = (cents: number, currency = "USD", lang: Lang = "es") =>
  new Intl.NumberFormat(DATE_LOCALE[lang], { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(cents / 100) + (currency === "USD" ? " USD" : "");
export const formatPrice = (cents: number, currency = "USD", lang: Lang = "es") => (cents === 0 ? translate(lang, "Gratis") : formatMoney(cents, currency, lang));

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

/** `items`: los cursos de la compra; el total es la suma. */
export async function createPayPalOrder(opts: { items: { title: string; cents: number }[]; currency: string; description: string; customId: string; brand: string }) {
  const money = (cents: number) => ({ currency_code: opts.currency, value: toValue(cents) });
  // Un curso que el cupón dejó gratis no va en la lista de PayPal.
  const paid = opts.items.filter((i) => i.cents > 0);
  const total = money(paid.reduce((sum, i) => sum + i.cents, 0));
  return call<{ id: string }>("/v2/checkout/orders", {
    method: "POST",
    body: {
      intent: "CAPTURE",
      purchase_units: [
        {
          custom_id: opts.customId,
          description: opts.description.slice(0, 127),
          amount: { ...total, breakdown: { item_total: total } },
          items: paid.map((i) => ({ name: i.title.slice(0, 127) || "Curso", quantity: "1", category: "DIGITAL_GOODS", unit_amount: money(i.cents) })),
        },
      ],
      application_context: { brand_name: opts.brand.slice(0, 127), shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" },
    },
  });
}

export type Capture = { id: string; status: string; amount: { currency_code: string; value: string }; custom_id?: string };
type OrderResponse = { id: string; status: string; purchase_units?: { custom_id?: string; payments?: { captures?: Capture[]; refunds?: Refund[] } }[] };
export type Refund = { id: string; status: string; amount: { currency_code: string; value: string }; custom_id?: string };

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

const CHARGED = new Set(["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"]);

/**
 * Registra el cobro de una compra (uno o varios cursos). La base comprueba que el monto sea la suma de los cursos, los
 * marca pagados, reparte cada comisión, gasta el cupón e inscribe al alumno en una sola operación: queda todo o nada.
 * Es seguro llamarlo varias veces.
 * Devuelve el estado final de la compra ("completed", "refunded", "failed", "amount") o "pending" si no se ha cobrado.
 */
export async function fulfillOrder(admin: SupabaseClient, orderId: string, capture: Capture): Promise<string> {
  if (!CHARGED.has(capture.status)) return "pending";
  const { data, error } = await admin.rpc("complete_order", {
    p_order: orderId,
    p_capture: capture.id,
    p_currency: capture.amount.currency_code,
    p_amount_cents: toCents(capture.amount.value),
  });
  if (error) throw new Error(`complete_order: ${error.message}`);
  if (data === "amount") console.error(`order ${orderId}: el cobro ${capture.id} no coincide con el precio`);
  return data as string;
}

/**
 * Anota el total devuelto hasta ahora de una compra (null = todo). `byPayment` dice cuánto se devolvió de cada curso
 * (id del pago -> centavos), si se sabe. Un reembolso parcial de un curso no quita la inscripción.
 */
export async function refundOrder(admin: SupabaseClient, orderId: string, totalCents: number | null, byPayment: Record<string, number> = {}): Promise<string> {
  const { data, error } = await admin.rpc("refund_order", { p_order: orderId, p_total: totalCents, p_by_payment: byPayment });
  if (error) throw new Error(`refund_order: ${error.message}`);
  return data as string;
}

/**
 * Pone una compra al día con lo que PayPal dice ahora mismo de su orden: cobro y reembolsos.
 * `known`: un reembolso recién hecho o avisado, por si la orden todavía no lo muestra.
 * "none" = la orden no tiene ningún cobro. Lanza un error si PayPal o la base no responden, para reintentar.
 */
export async function syncOrder(admin: SupabaseClient, orderId: string, known?: Refund) {
  const { ok, status, data } = await getPayPalOrder(orderId);
  if (status === 404) return { status: "none", expired: true, order: null };
  if (!ok) throw new Error(`PayPal order ${status}`);
  const capture = firstCapture(data);
  if (!capture) return { status: "none", expired: false, order: data };
  let result = await fulfillOrder(admin, orderId, capture);
  if (result === "completed" && (capture.status !== "COMPLETED" || known)) {
    const refunds = new Map((data.purchase_units?.[0]?.payments?.refunds ?? []).map((r) => [r.id, r]));
    if (known) refunds.set(known.id, { ...refunds.get(known.id), ...known });
    const byPayment: Record<string, number> = {};
    let total = 0;
    for (const r of refunds.values()) {
      if (r.status !== "COMPLETED") continue;
      const cents = toCents(r.amount.value);
      total += cents;
      // Las devoluciones hechas desde Ventas llevan el id del pago del curso.
      if (r.custom_id) byPayment[r.custom_id] = (byPayment[r.custom_id] ?? 0) + cents;
    }
    result = await refundOrder(admin, orderId, capture.status === "REFUNDED" ? null : total, byPayment);
  }
  return { status: result, expired: false, order: data };
}

/** Devuelve al alumno lo pagado por un curso. `paymentId` viaja con la devolución para saber de qué curso es. */
export async function refundCapture(captureId: string, opts: { paymentId: string; amountCents: number; currency: string }) {
  return call<Partial<Refund>>(`/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
    method: "POST",
    // El mismo intento repetido (doble clic) no devuelve dos veces.
    requestId: `refund-${opts.paymentId}-${opts.amountCents}`,
    body: { amount: { currency_code: opts.currency, value: toValue(opts.amountCents) }, custom_id: opts.paymentId },
  });
}
