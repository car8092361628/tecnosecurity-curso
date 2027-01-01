// Cobros: confirmar y devolver pedidos de PayPal y transferencias. Equivale a las funciones de cobros, cupones,
// 08_transferencias.sql y 09_carrito.sql. Un pedido puede llevar varias líneas (carrito), una por curso. Las llama solo el servidor.
import { deleteBatch, insertBatch, updateBatch, type Row } from "./escritura.ts";
import { byId, now } from "./solicitudes.ts";
import { left, trim } from "./textos.ts";
import type { Transaction } from "./transaccion.ts";

type Payment = {
  id: string; tenant_id: string; course_id: string | null; user_id: string | null; status: string; amount_cents: number; currency: string;
  instructor_share: number; refunded_cents: number; refunded_at: string | null; coupon_id: string | null;
};
const COLUMNS = [
  "id", "tenant_id", "course_id", "user_id", "status", "amount_cents", "currency", "instructor_share", "refunded_cents", "refunded_at", "coupon_id",
] as const;
const FINAL = ["completed", "refunded", "failed"];
const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);
/** a × b ÷ c, sin decimales. Con enteros grandes, porque en centavos el producto puede pasar de lo que admite un número. */
const share = (a: number, b: number, c: number) => Number((BigInt(a) * BigInt(b)) / BigInt(c));

const linesOf = (tx: Transaction, order: string) => tx.read<Payment>(COLUMNS, "payments WHERE provider_order_id = ?3 ORDER BY id", order);
/** Cambia un pago en la base y en la copia que usa esta función. */
function update(tx: Transaction, payment: Payment, values: Row & Partial<Payment>): void {
  tx.write(updateBatch("payments", values, byId(payment.id), tx.writer));
  Object.assign(payment, values);
}
const statusOf = (lines: Payment[], otherwise: string) =>
  lines.some((l) => l.status === "completed") ? "completed" : lines.some((l) => l.status === "refunded") ? "refunded" : otherwise;

/** Suma un uso al cupón, si le quedan. `used` cuenta los que ya sumó esta función. */
async function redeem(tx: Transaction, coupon: string, used: Map<string, number>): Promise<boolean> {
  const [found] = await tx.read<{ uses: number; max_uses: number | null }>(["uses", "max_uses"], "coupons WHERE id = ?3", coupon);
  if (!found) return false;
  const uses = found.uses + (used.get(coupon) ?? 0);
  if (found.max_uses !== null && uses >= found.max_uses) return false;
  tx.write(updateBatch("coupons", { uses: uses + 1 }, byId(coupon), tx.writer));
  used.set(coupon, (used.get(coupon) ?? 0) + 1);
  return true;
}
export const redeemCoupon = (tx: Transaction, { p_coupon }: { p_coupon: string }) => redeem(tx, p_coupon, new Map());

/** Da el pago por cobrado: reparte el dinero, gasta el cupón e inscribe al alumno. */
async function complete(tx: Transaction, payment: Payment, capture: string | null, used: Map<string, number>): Promise<void> {
  const [course] = await tx.read<{ instructor_id: string | null; percent: number }>(
    { instructor_id: "c.instructor_id", percent: "t.instructor_share" }, "courses c, tenants t WHERE c.id = ?3 AND t.id = ?4", payment.course_id, payment.tenant_id,
  );
  const percent = course?.instructor_id ? course.percent : 0;
  const instructor_cents = share(payment.amount_cents, percent, 100);
  update(tx, payment, {
    status: "completed", provider_capture_id: capture, completed_at: now(), instructor_id: course?.instructor_id ?? null,
    instructor_share: percent, instructor_cents, platform_cents: payment.amount_cents - instructor_cents,
  });
  if (payment.coupon_id) await redeem(tx, payment.coupon_id, used);
  if (payment.user_id && payment.course_id) {
    const { user_id, course_id, tenant_id } = payment;
    tx.write(insertBatch("enrollments", [{ user_id, course_id, tenant_id }], tx.writer, "ignore"));
  }
}

type Capture = { p_order: string; p_capture: string | null; p_currency: string | null; p_amount_cents: number | null };
/** PayPal avisa que cobró el pedido. Puede avisar varias veces: solo cuenta la primera. */
export async function completeOrder(tx: Transaction, { p_order, p_capture, p_currency, p_amount_cents }: Capture): Promise<string> {
  const lines = await linesOf(tx, p_order);
  if (!lines.length) return "missing";
  const open = lines.filter((l) => !FINAL.includes(l.status));
  if (open.length) {
    if (lines.some((l) => l.currency !== p_currency) || sum(lines.map((l) => l.amount_cents)) !== p_amount_cents) {
      for (const line of open) update(tx, line, { status: "failed", provider_capture_id: p_capture });
      return "amount";
    }
    const used = new Map<string, number>();
    for (const line of open) await complete(tx, line, p_capture, used);
  }
  return statusOf(lines, "failed");
}

/** Deja el pago con `total` devuelto en conjunto; sin total, entero. Si se devuelve todo, retira la inscripción. */
function refund(tx: Transaction, payment: Payment, total: number | null): string {
  if (payment.status !== "completed") return payment.status;
  const refunded_cents = Math.min(payment.amount_cents, Math.max(payment.refunded_cents, total ?? payment.amount_cents, 0));
  const rest = payment.amount_cents - refunded_cents;
  if (rest > 0) {
    const instructor_cents = share(rest, payment.instructor_share, 100);
    const refunded_at = refunded_cents > payment.refunded_cents ? now() : payment.refunded_at;
    update(tx, payment, { refunded_cents, instructor_cents, platform_cents: rest - instructor_cents, refunded_at });
    return "completed";
  }
  update(tx, payment, { status: "refunded", refunded_cents, refunded_at: now() });
  tx.write(
    deleteBatch("enrollments", (row, bind) => {
      const [user, course] = [bind(payment.user_id), bind(payment.course_id)];
      // Salvo que haya pagado el mismo curso en otro pedido.
      return `${row}.user_id = ${user} AND ${row}.course_id = ${course} AND NOT EXISTS (
        SELECT 1 FROM payments o WHERE o.id <> ${bind(payment.id)} AND o.status = 'completed' AND o.user_id = ${user} AND o.course_id = ${course})`;
    }, tx.writer),
  );
  return "refunded";
}

type Refund = { p_order: string; p_total: number | null; p_by_payment?: Record<string, number> };
/** PayPal avisa que devolvió dinero. `p_total` es lo devuelto en total; `p_by_payment`, lo que se sabe de cada línea. */
export async function refundOrder(tx: Transaction, { p_order, p_total, p_by_payment = {} }: Refund): Promise<string> {
  const lines = await linesOf(tx, p_order);
  if (!lines.length) return "missing";
  const paid = lines.filter((l) => l.status === "completed" || l.status === "refunded");
  const refundable = () => lines.filter((l) => l.status === "completed" && l.amount_cents > 0);
  if (p_total === null || (paid.length && p_total >= sum(paid.map((l) => l.amount_cents)))) {
    for (const line of lines) refund(tx, line, null);
  } else {
    for (const line of refundable()) if (Number(p_by_payment[line.id] ?? 0) > 0) refund(tx, line, Number(p_by_payment[line.id]));
    const pending = p_total - sum(lines.map((l) => l.refunded_cents));
    if (pending > 0) {
      // Lo que no se sabe de qué línea es: de la única que le queda justo eso o, si no, repartido en proporción.
      const open = refundable().map((line) => ({ line, rest: line.amount_cents - line.refunded_cents }));
      const exact = open.filter((o) => o.rest === pending);
      if (exact.length === 1) refund(tx, exact[0].line, null);
      else {
        const total = sum(open.map((o) => o.rest));
        let seen = 0;
        for (const { line, rest } of open) {
          refund(tx, line, line.refunded_cents + share(seen + rest, pending, total) - share(seen, pending, total));
          seen += rest;
        }
      }
    }
  }
  return statusOf(lines, lines.map((l) => l.status).sort()[0]);
}

const transferLines = (tx: Transaction, order: string, tenant: string) =>
  tx.read<Payment>(COLUMNS, "payments WHERE provider_order_id = ?3 AND tenant_id = ?4 AND provider = 'transferencia' ORDER BY id", order, tenant);

type Transfer = { p_order: string; p_tenant: string; p_actor: string | null };
/** El administrador vio llegar la transferencia. */
export async function confirmTransfer(tx: Transaction, { p_order, p_tenant, p_reference, p_actor }: Transfer & { p_reference: string | null }): Promise<string> {
  const lines = await transferLines(tx, p_order, p_tenant);
  if (!lines.length) return "missing";
  for (const line of lines) {
    if (line.status !== "pending") return line.status;
    // Sin alumno o sin curso no hay a quién inscribir.
    if (!line.user_id || !line.course_id) return "missing";
    // Ya tiene el curso (pagó con PayPal o lo inscribieron): no se registra una segunda venta.
    if (await tx.holds("EXISTS (SELECT 1 FROM enrollments WHERE user_id = ?3 AND course_id = ?4)", line.user_id, line.course_id)) return "enrolled";
  }
  const used = new Map<string, number>();
  for (const line of lines) {
    update(tx, line, { reference: left(trim(p_reference), 100), handled_by: p_actor });
    await complete(tx, line, null, used);
  }
  return "completed";
}

/** Descarta una transferencia pendiente o anula una ya confirmada. */
export async function voidTransfer(tx: Transaction, { p_order, p_tenant, p_actor }: Transfer): Promise<string> {
  let result = "missing";
  for (const line of await transferLines(tx, p_order, p_tenant)) {
    if (line.status === "pending" || line.status === "completed") update(tx, line, { handled_by: p_actor });
    if (line.status === "pending") {
      update(tx, line, { status: "cancelled" });
      result = "cancelled";
    } else result = refund(tx, line, null);
  }
  return result;
}
