import type { Lang } from "@/i18n/config";
import { translate } from "@/i18n/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatPrice } from "@/lib/paypal";

export type Coupon = {
  id: string;
  code: string;
  course_id: string | null;
  percent_off: number | null;
  amount_off_cents: number | null;
  max_uses: number | null;
  uses: number;
  expires_at: string | null;
  active: boolean;
};

export const COUPON_FIELDS = "id, code, course_id, percent_off, amount_off_cents, max_uses, uses, expires_at, active";

export function normalizeCouponCode(code: unknown) {
  return String(code ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

export function discountLabel(c: Pick<Coupon, "percent_off" | "amount_off_cents">, currency = "USD", lang: Lang = "es") {
  const amount = c.percent_off ? `${c.percent_off}%` : formatPrice(c.amount_off_cents ?? 0, currency, lang);
  return translate(lang, "{amount} de descuento", { amount });
}

export function applyCoupon(priceCents: number, c: Pick<Coupon, "percent_off" | "amount_off_cents">) {
  const discount = c.percent_off ? Math.round((priceCents * c.percent_off) / 100) : Math.min(priceCents, c.amount_off_cents ?? 0);
  const finalCents = Math.max(0, priceCents - discount);
  // PayPal no cobra menos de 1 dólar con comodidad: si queda por debajo, el curso sale gratis.
  return finalCents < 100 ? { finalCents: 0, discountCents: priceCents } : { finalCents, discountCents: discount };
}

/**
 * Busca un cupón válido para alguno de los cursos (con el cliente administrador: el alumno no puede leer la tabla).
 * Devuelve el cupón o un mensaje para el alumno.
 */
export async function findCoupon(admin: SupabaseClient, tenantId: string, courseIds: string[], rawCode: unknown) {
  const code = normalizeCouponCode(rawCode);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return { error: "Escribe un código de cupón válido." } as const;
  const { data } = await admin.from("coupons").select(COUPON_FIELDS).eq("tenant_id", tenantId).eq("code", code).maybeSingle<Coupon>();
  if (!data || !data.active) return { error: "Ese cupón no existe o ya no está activo." } as const;
  if (data.course_id && !courseIds.includes(data.course_id)) return { error: courseIds.length > 1 ? "Ese cupón no sirve para estos cursos." : "Ese cupón no sirve para este curso." } as const;
  if (data.expires_at && new Date(data.expires_at) < new Date()) return { error: "Ese cupón ya venció." } as const;
  if (data.max_uses !== null && data.uses >= data.max_uses) return { error: "Ese cupón ya se usó todas las veces permitidas." } as const;
  return { coupon: data } as const;
}

export type PricedLine<C> = { course: C; finalCents: number; discountCents: number; couponId: string | null };

/**
 * Precio final de cada curso de la compra. El cupón descuenta en cada curso para el que sirve y gasta un uso por curso,
 * igual que si se compraran por separado; si le quedan menos usos que cursos, se aplica primero a los más caros.
 */
export function priceLines<C extends { id: string; price_cents: number }>(courses: C[], coupon: Pick<Coupon, "id" | "course_id" | "percent_off" | "amount_off_cents" | "max_uses" | "uses"> | null): PricedLine<C>[] {
  const usesLeft = coupon?.max_uses == null ? Infinity : coupon.max_uses - coupon.uses;
  const discounted = new Set(
    courses.filter((c) => coupon && (!coupon.course_id || coupon.course_id === c.id)).sort((a, b) => b.price_cents - a.price_cents).slice(0, usesLeft).map((c) => c.id),
  );
  return courses.map((course) =>
    coupon && discounted.has(course.id)
      ? { course, ...applyCoupon(course.price_cents, coupon), couponId: coupon.id }
      : { course, finalCents: course.price_cents, discountCents: 0, couponId: null },
  );
}

export const totalCents = (lines: { finalCents: number }[]) => lines.reduce((sum, l) => sum + l.finalCents, 0);
