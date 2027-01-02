import { d1Binding } from "@/lib/d1/conexion";

export type OAuthProvider = "google" | "apple";

/**
 * Proveedores de inicio de sesión activos: en Supabase, los de Authentication → Sign In / Providers;
 * con las cuentas en D1, Google si están sus claves. Así los botones solo aparecen
 * cuando el proveedor ya está configurado.
 */
export async function enabledOAuthProviders(): Promise<OAuthProvider[]> {
  if (d1Binding()) return process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? ["google"] : [];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  try {
    const res = await fetch(`${url}/auth/v1/settings`, {
      headers: { apikey: key },
      next: { revalidate: 300 },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { external?: Record<string, boolean> };
    const external = data.external ?? {};
    return (["google", "apple"] as const).filter((p) => external[p] === true);
  } catch {
    return [];
  }
}

/** Nombre y apellidos a partir de los datos que envían Google o Apple. */
export function namesFromMetadata(meta: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let first = str(meta.given_name) || str(meta.first_name);
  let last = str(meta.family_name) || str(meta.last_name);
  if (!first) {
    const full = str(meta.full_name) || str(meta.name);
    const parts = full.split(/\s+/).filter(Boolean);
    first = parts.shift() ?? "";
    last = last || parts.join(" ");
  }
  return { first: first.slice(0, 80), last: last.slice(0, 80) };
}
