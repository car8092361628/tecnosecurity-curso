"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PayPalCheckout } from "@/components/paypal-checkout";

type Applied = { code: string; label: string; finalCents: number; finalLabel: string };

/** Precio, cupón de descuento y pago. El servidor valida el cupón y calcula el precio final. */
export function CourseCheckout({ courseId, clientId, priceLabel }: { courseId: string; clientId: string | null; priceLabel: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [applied, setApplied] = useState<Applied | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function apply(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    const res = await fetch("/api/cupones/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, code }) });
    const data = (await res.json()) as Partial<Applied> & { error?: string };
    setBusy(false);
    if (!res.ok || !data.code) return setMessage(data.error ?? "No se pudo revisar el cupón.");
    setApplied(data as Applied);
  }

  async function redeem() {
    if (!applied) return;
    setBusy(true);
    setMessage("");
    const res = await fetch("/api/cupones/canjear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, code: applied.code }) });
    const data = (await res.json()) as { redirect?: string; error?: string };
    if (res.ok && data.redirect) {
      router.push(data.redirect);
      router.refresh();
      return;
    }
    setBusy(false);
    setMessage(data.error ?? "No se pudo canjear el cupón.");
  }

  return (
    <div className="max-w-sm">
      <p className="mb-3 text-3xl font-extrabold">
        {applied ? (
          <>
            {applied.finalLabel} <span className="text-lg font-semibold text-white/70 line-through">{priceLabel}</span>
          </>
        ) : (
          priceLabel
        )}
      </p>
      {applied ? (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded bg-white/95 px-2 py-0.5 font-semibold text-emerald-800">Cupón {applied.code}: {applied.label}</span>
          <button type="button" className="underline" onClick={() => { setApplied(null); setCode(""); }}>Quitar</button>
        </p>
      ) : open ? (
        <form onSubmit={apply} className="mb-3 flex gap-2">
          <input
            className="input text-slate-900"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Código del cupón"
            maxLength={30}
            aria-label="Código del cupón"
            autoFocus
          />
          <button className="btn-light whitespace-nowrap" disabled={busy || code.trim().length < 3}>Aplicar</button>
        </form>
      ) : (
        <button type="button" className="mb-3 text-sm underline" onClick={() => setOpen(true)}>¿Tienes un cupón de descuento?</button>
      )}
      {message && <p className="mb-3 rounded bg-white/95 px-3 py-2 text-sm text-red-700">{message}</p>}

      {applied?.finalCents === 0 ? (
        <button type="button" className="btn-light" disabled={busy} onClick={redeem}>{busy ? "Inscribiendo…" : "Inscribirme gratis con el cupón"}</button>
      ) : clientId ? (
        <PayPalCheckout key={applied?.code ?? "sin-cupon"} courseId={courseId} clientId={clientId} couponCode={applied?.code} />
      ) : (
        <p className="rounded bg-white/15 px-3 py-2 text-sm">Las compras se habilitarán muy pronto.</p>
      )}
    </div>
  );
}
