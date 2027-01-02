import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { siteClient } from "@/lib/archivos/navegador";

/** El sitio se compiló para Cloudflare con DATA_BACKEND=d1 (lo fija vite.config.ts): nada va a Supabase. */
export const ownBackend = process.env.NEXT_PUBLIC_DATA_BACKEND === "d1";

/** Cliente para el navegador: sube archivos y avisa de visitas y errores (usa la sesión de las cookies). */
export function createBrowserSupabase(): SupabaseClient {
  if (ownBackend) return siteClient as unknown as SupabaseClient;
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
}
