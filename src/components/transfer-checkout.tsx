"use client";

import { useState } from "react";
import { useT } from "@/components/i18n-provider";
import type { TransferRequest } from "@/lib/transfers";

/**
 * Pago por transferencia. Primero se registra la solicitud (con su código) y luego se abre WhatsApp con un enlace
 * normal: abrirlo después de esperar al servidor lo bloquearían Safari y otros navegadores.
 */
export function TransferCheckout({ courseId, couponCode, pending = null }: { courseId: string; couponCode?: string; pending?: TransferRequest | null }) {
  const { t } = useT();
  const [request, setRequest] = useState(pending);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/transferencias", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, couponCode }) });
      const data = (await res.json()) as TransferRequest & { error?: string };
      if (res.ok && data.url) setRequest(data);
      else setMessage(data.error ?? t("No se pudo iniciar el pago."));
    } catch {
      setMessage(t("No se pudo iniciar el pago."));
    }
    setBusy(false);
  }

  return (
    <div className="mt-3 rounded-xl bg-white p-3 text-sm text-slate-800">
      {request ? (
        <>
          <p className="font-semibold">{t("Tu solicitud de transferencia: {code}", { code: request.code })}</p>
          <p className="mt-1">{t("Total: {amount}. Escríbenos por WhatsApp para recibir los datos de la cuenta y envía tu comprobante. Al confirmar el pago tendrás acceso al curso.", { amount: request.amountLabel })}</p>
          <a className="btn mt-3 w-full" href={request.url} target="_blank" rel="noopener noreferrer">{t("Abrir WhatsApp")}</a>
        </>
      ) : (
        <button type="button" className="btn-secondary w-full" disabled={busy} onClick={start}>{busy ? t("Preparando…") : t("Pagar por transferencia (WhatsApp)")}</button>
      )}
      {message && <p className="mt-2 text-red-700">{message}</p>}
    </div>
  );
}
