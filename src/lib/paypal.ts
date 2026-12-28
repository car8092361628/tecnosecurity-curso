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
const toCents = (value: string) => Math.round(Number.parseFloat(value) * 100);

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
type OrderResponse = { id: string; status: string; purchase_units?: { custom_id?: string; payments?: { captures?: Capture[] } }[] };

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

type PaymentRow = { id: string; tenant_id: string; course_id: string | null; user_id: string | null; status: string; amount_cents: number; currency: string };

/**
 * Marca un pago como completado si la captura de PayPal coincide en monto y moneda,
 * reparte la comisión e inscribe al alumno. Es seguro llamarlo varias veces.
 */
export async function fulfillPayment(admin: SupabaseClient, payment: PaymentRow, capture: Capture) {
  if (payment.status === "completed") return { ok: true as const };
  if (capture.status !== "COMPLETED") return { ok: false as const, reason: "pending" };
  if (capture.amount.currency_code !== payment.currency || toCents(capture.amount.value) !== payment.amount_cents) {
    await admin.from("payments").update({ status: "failed", provider_capture_id: capture.id }).eq("id", payment.id);
    return { ok: false as const, reason: "amount" };
  }
  const [{ data: course }, { data: tenant }] = await Promise.all([
    admin.from("courses").select("instructor_id").eq("id", payment.course_id ?? "").maybeSingle(),
    admin.from("tenants").select("instructor_share").eq("id", payment.tenant_id).maybeSingle(),
  ]);
  const instructorId = course?.instructor_id ?? null;
  const share = instructorId ? (tenant?.instructor_share ?? 70) : 0;
  const instructorCents = Math.floor((payment.amount_cents * share) / 100);
  const { data: updated, error } = await admin
    .from("payments")
    .update({
      status: "completed",
      provider_capture_id: capture.id,
      instructor_id: instructorId,
      instructor_share: share,
      instructor_cents: instructorCents,
      platform_cents: payment.amount_cents - instructorCents,
      completed_at: new Date().toISOString(),
    })
    .eq("id", payment.id)
    .neq("status", "completed")
    .select("id");
  if (error) return { ok: false as const, reason: "db" };
  // El cupón cuenta como usado solo cuando el pago se confirma (y una sola vez por pago).
  // Consulta aparte: si aún no se ejecutó cupones.sql, falla sin afectar el pago.
  if (updated?.length) {
    const { data: withCoupon } = await admin.from("payments").select("coupon_id").eq("id", payment.id).maybeSingle();
    if (withCoupon?.coupon_id) await admin.rpc("redeem_coupon", { p_coupon: withCoupon.coupon_id });
  }
  if (payment.user_id && payment.course_id) {
    await admin
      .from("enrollments")
      .upsert({ user_id: payment.user_id, course_id: payment.course_id, tenant_id: payment.tenant_id }, { ignoreDuplicates: true });
  }
  return { ok: true as const };
}
