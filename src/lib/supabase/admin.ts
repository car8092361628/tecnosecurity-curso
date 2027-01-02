import { createClient } from "@supabase/supabase-js";
import { d1Binding, ownClient } from "@/lib/d1/conexion";
import { SERVER } from "@/lib/d1/escritura";

export function isAdminClientConfigured() {
  return Boolean(d1Binding()) || Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Cliente con la clave service_role: salta la seguridad por filas.
 * Úsalo SOLO en el servidor y solo para registrar pagos (de PayPal ya verificados, o transferencias tras requireAdmin).
 */
export function createAdminClient() {
  if (typeof window !== "undefined") throw new Error("createAdminClient solo se usa en el servidor");
  if (d1Binding()) return ownClient(async () => SERVER);
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
