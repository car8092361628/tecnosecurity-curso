import { createClient } from "@supabase/supabase-js";
import { withD1 } from "@/lib/d1/conexion";
import { SERVER } from "@/lib/d1/escritura";

export function isAdminClientConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Cliente con la clave service_role: salta la seguridad por filas.
 * Úsalo SOLO en el servidor y solo para registrar pagos (de PayPal ya verificados, o transferencias tras requireAdmin).
 */
export function createAdminClient() {
  if (typeof window !== "undefined") throw new Error("createAdminClient solo se usa en el servidor");
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return withD1(supabase, async () => SERVER);
}
