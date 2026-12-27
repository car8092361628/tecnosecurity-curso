"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { describeError, reportError, setTelemetryTenant, trackView } from "@/lib/telemetry";

/** Cuenta cada página que se abre y avisa de los errores del navegador al panel general. */
export function Tracker({ tenantId }: { tenantId: string | null }) {
  const pathname = usePathname();

  useEffect(() => {
    setTelemetryTenant(tenantId);
  }, [tenantId]);

  useEffect(() => {
    if (pathname) trackView(pathname);
  }, [pathname]);

  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      // Errores de scripts de otros sitios llegan sin detalle; no sirven para nada.
      if (!e.message || e.message === "Script error.") return;
      reportError(e.message, { stack: e.error instanceof Error ? e.error.stack : undefined });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const { message, stack } = describeError(e.reason);
      reportError(message, { stack });
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
