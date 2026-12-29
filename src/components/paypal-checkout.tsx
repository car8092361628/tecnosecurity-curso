"use client";

import { useT } from "@/components/i18n-provider";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type PayPalButtons = { render: (el: HTMLElement) => Promise<void>; close?: () => void };
type PayPalSDK = {
  Buttons: (opts: {
    style?: Record<string, string>;
    createOrder: () => Promise<string>;
    onApprove: (data: { orderID: string }) => Promise<void>;
    onError?: (err: unknown) => void;
    onCancel?: () => void;
  }) => PayPalButtons;
};
declare global {
  interface Window { paypal?: PayPalSDK }
}

let sdkPromise: Promise<PayPalSDK> | null = null;
function loadSdk(clientId: string, locale: string) {
  if (window.paypal) return Promise.resolve(window.paypal);
  sdkPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture&components=buttons&locale=${locale}`;
    s.async = true;
    // PayPal reutiliza el código de un solo uso de la página para sus propios scripts (ver src/lib/csp.ts).
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
    if (nonce) {
      s.nonce = nonce;
      s.setAttribute("data-csp-nonce", nonce);
    }
    s.onload = () => (window.paypal ? resolve(window.paypal) : reject(new Error("PayPal no cargó")));
    s.onerror = () => { sdkPromise = null; reject(new Error("PayPal no cargó")); };
    document.head.appendChild(s);
  });
  return sdkPromise;
}

/** Botones de PayPal (incluye "Tarjeta de débito o crédito"). El servidor crea y confirma la orden. */
export function PayPalCheckout({ courseIds, clientId, locale, couponCode }: { courseIds: string[]; clientId: string; locale: string; couponCode?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useT();
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // La lista llega nueva en cada actualización de la página; como texto, los botones solo se rehacen si cambia.
  const ids = courseIds.join(".");

  useEffect(() => {
    let buttons: PayPalButtons | null = null;
    let cancelled = false;
    loadSdk(clientId, locale)
      .then((paypal) => {
        if (cancelled || !ref.current) return;
        buttons = paypal.Buttons({
          style: { layout: "vertical", shape: "rect", label: "pay" },
          createOrder: async () => {
            setMessage("");
            const res = await fetch("/api/paypal/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseIds: ids.split("."), couponCode }) });
            const data = (await res.json()) as { id?: string; error?: string };
            if (!res.ok || !data.id) {
              setMessage(data.error ?? t("No se pudo iniciar el pago."));
              throw new Error(data.error);
            }
            return data.id;
          },
          onApprove: async ({ orderID }) => {
            setBusy(true);
            const res = await fetch(`/api/paypal/orders/${encodeURIComponent(orderID)}/capture`, { method: "POST" });
            const data = (await res.json()) as { redirect?: string; error?: string };
            if (res.ok && data.redirect) {
              router.push(data.redirect);
              router.refresh();
              return;
            }
            setBusy(false);
            setMessage(data.error ?? t("No se pudo confirmar el pago."));
          },
          onCancel: () => setMessage(t("Cancelaste el pago. No se te cobró nada.")),
          onError: () => setMessage((m) => m || t("Hubo un problema con PayPal. Intenta de nuevo.")),
        });
        return buttons.render(ref.current);
      })
      .catch(() => setMessage(t("No se pudo cargar PayPal. Revisa tu conexión o desactiva el bloqueador de anuncios.")));
    return () => {
      cancelled = true;
      buttons?.close?.();
    };
  }, [clientId, ids, couponCode, router, locale, t]);

  return (
    <div className="rounded-xl bg-white p-3 text-slate-800">
      {busy && <p className="mb-2 text-sm font-semibold">{t("Confirmando tu pago…")}</p>}
      <div ref={ref} className={busy ? "pointer-events-none opacity-50" : ""} />
      {message && <p className="mt-2 text-sm text-red-700">{message}</p>}
      <p className="mt-2 text-xs text-slate-500">{t("Paga con tu cuenta PayPal o con tarjeta de débito o crédito, sin crear cuenta.")}</p>
    </div>
  );
}
