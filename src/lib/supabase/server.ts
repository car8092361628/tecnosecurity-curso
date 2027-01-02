import { createServerClient } from "@supabase/ssr";
import { createClient as createPlainClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { d1Binding, withD1 } from "@/lib/d1/conexion";
import type { Actor } from "@/lib/d1/permisos";

export function isSupabaseConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}

export async function createClient() {
  const binding = d1Binding();
  if (binding) {
    const { siteSession } = await import("@/lib/cuentas/sitio");
    const { auth, actor } = await siteSession(binding);
    // De Supabase solo quedan los archivos, y allí esta sesión no existe: las descargas y subidas privadas llegan en la fase 4.
    const supabase = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return withD1(Object.assign(supabase, { auth }) as unknown as SupabaseClient, actor);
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
  return withD1(supabase, currentActor(supabase));
}

/** Quién hace la consulta, según su sesión ya comprobada. Se recuerda mientras la sesión sea la misma. */
function currentActor(supabase: SupabaseClient): () => Promise<Actor> {
  let known: { token: string | undefined; actor: Promise<Actor> } | null = null;
  return async () => {
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    if (!known || known.token !== token) {
      const claims = async (): Promise<Actor> => {
        const { data } = token ? await supabase.auth.getClaims(token) : { data: null };
        return { userId: data?.claims.sub ?? null, mfa: data?.claims.aal === "aal2" };
      };
      known = { token, actor: claims() };
    }
    return known.actor;
  };
}
