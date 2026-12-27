import { createBrowserClient } from "@supabase/ssr";

/** Cliente de Supabase en el navegador (usa la sesión de las cookies). Solo para subir archivos. */
export function createBrowserSupabase() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
}
