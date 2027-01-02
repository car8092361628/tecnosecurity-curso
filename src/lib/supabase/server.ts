import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { d1Binding, ownClient } from "@/lib/d1/conexion";

/** Hay de dónde sacar los datos: D1 en Cloudflare o Supabase. */
export function isSupabaseConfigured() {
  return Boolean(d1Binding()) || Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}

export async function createClient() {
  const binding = d1Binding();
  if (binding) {
    const { siteSession } = await import("@/lib/cuentas/sitio");
    const { auth, actor } = await siteSession(binding);
    return ownClient(actor, auth);
  }
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Llamado desde un Server Component: se ignora, la sesión se refresca en acciones.
          }
        },
      },
    },
  );
  return supabase;
}
