"use client";

import { useState, useTransition } from "react";
import { confirmTotpEnroll, startTotpEnroll } from "@/app/mfa/actions";

/** Activa la app autenticadora: muestra el QR, la clave para escribir a mano y pide el primer código. */
export function TotpEnroll({ next }: { next: string }) {
  const [step, setStep] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const begin = () =>
    start(async () => {
      setError(null);
      const res = await startTotpEnroll();
      if ("error" in res) setError(res.error);
      else setStep(res);
    });

  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!step) return;
    start(async () => {
      setError(null);
      const res = await confirmTotpEnroll(step.factorId, code, next);
      if (res?.error) setError(res.error);
    });
  };

  if (!step) {
    return (
      <div>
        {error && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button className="btn" onClick={begin} disabled={pending}>
          {pending ? "Preparando…" : "Activar app autenticadora"}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={confirm} className="space-y-4">
      <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
        <li>Instala Google Authenticator o Microsoft Authenticator en tu teléfono.</li>
        <li>En la app, toca “Agregar” y escanea este código QR.</li>
        <li>Escribe abajo el código de 6 dígitos que aparece.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={step.qr} alt="Código QR para la app autenticadora" width={180} height={180} className="rounded-lg border border-slate-200 bg-white p-2" />
        <div className="min-w-0 text-sm">
          <p className="text-slate-600">¿No puedes escanear? Escribe esta clave en la app:</p>
          <code className="mt-1 block break-all rounded bg-slate-100 px-2 py-1 font-mono text-xs">{step.secret}</code>
        </div>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <input
          className="input max-w-[12rem] text-center font-mono text-xl tracking-[0.4em]"
          aria-label="Código de 6 dígitos"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="000000"
          required
          autoFocus
        />
        <button className="btn" disabled={pending}>{pending ? "Verificando…" : "Confirmar y activar"}</button>
      </div>
    </form>
  );
}
