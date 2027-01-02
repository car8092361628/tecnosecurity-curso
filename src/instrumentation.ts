import type { Instrumentation } from "next";
import { d1Binding } from "@/lib/d1/conexion";

/** Guarda en el panel general los errores que ocurren en el servidor (páginas, acciones y rutas). */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const message = err instanceof Error ? err.message || err.name : String(err);
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : null;
  const ua = request.headers["user-agent"];
  const values = {
    p_tenant: null,
    p_source: "servidor",
    p_message: `${message} [${context.routeType} ${context.routePath}]`,
    p_digest: digest,
    p_path: request.path,
    p_stack: err instanceof Error ? (err.stack ?? null) : null,
    p_user_agent: Array.isArray(ua) ? ua[0] : (ua ?? null),
  };
  try {
    if (d1Binding()) {
      const { createAdminClient } = await import("@/lib/supabase/admin");
      await createAdminClient().rpc("log_error", values);
      return;
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    await fetch(`${url}/rest/v1/rpc/log_error`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify(values),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Si no se puede registrar, no se interrumpe la respuesta.
  }
};
