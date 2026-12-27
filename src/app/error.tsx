"use client";

import { useEffect } from "react";
import { describeError, reportError } from "@/lib/telemetry";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Los errores del servidor (con digest) ya los registra instrumentation.ts con el detalle completo.
    const digest = error instanceof Error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";
    if (!digest) reportError(describeError(error).message, { stack: describeError(error).stack });
  }, [error]);

  return (
    <div className="mx-auto max-w-lg px-4 py-20 text-center">
      <h1 className="text-2xl font-bold">Algo salió mal</h1>
      <p className="mt-2 text-slate-600">Ya quedó registrado para revisarlo. Puedes intentarlo otra vez.</p>
      <button className="btn mt-6" onClick={() => retry()}>Intentar de nuevo</button>
    </div>
  );
}
