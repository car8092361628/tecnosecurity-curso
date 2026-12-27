"use client";

import { useEffect } from "react";
import { describeError, reportError } from "@/lib/telemetry";
import "./globals.css";

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const digest = error instanceof Error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";
    if (!digest) reportError(describeError(error).message, { stack: describeError(error).stack });
  }, [error]);

  return (
    <html lang="es">
      <body className="bg-slate-50 text-slate-900">
        <div className="mx-auto max-w-lg px-4 py-20 text-center">
          <h1 className="text-2xl font-bold">Algo salió mal</h1>
          <p className="mt-2 text-slate-600">Ya quedó registrado para revisarlo. Puedes intentarlo otra vez.</p>
          <button className="btn mt-6" onClick={() => retry()}>Intentar de nuevo</button>
        </div>
      </body>
    </html>
  );
}
