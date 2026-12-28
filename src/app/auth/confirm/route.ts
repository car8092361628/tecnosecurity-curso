import { getT } from "@/i18n/server";
import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { namesFromMetadata } from "@/lib/oauth";

/**
 * Destino de los enlaces de correo de Supabase (recuperar contraseña, confirmar cuenta)
 * y de la vuelta desde Google o Apple.
 */
export async function GET(request: NextRequest) {
  const { t } = await getT();
  const url = request.nextUrl;
  const rawNext = url.searchParams.get("next") ?? "/";
  const next = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  // Google o Apple devolvieron un error (por ejemplo, la persona canceló).
  if (url.searchParams.get("error")) {
    const msg = t("No se completó el inicio de sesión. Inténtalo de nuevo o entra con tu correo.");
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}&next=${encodeURIComponent(next)}`, url.origin));
  }

  const supabase = await createClient();
  let ok = false;
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
    // Con Google o Apple el perfil se crea sin nombre: lo completamos con lo que envían.
    const user = data?.user;
    if (ok && user && user.app_metadata?.provider !== "email") {
      const { data: profile } = await supabase.from("profiles").select("first_name, last_name").eq("id", user.id).maybeSingle();
      if (profile && !profile.first_name) {
        const { first, last } = namesFromMetadata(user.user_metadata ?? {});
        if (first) await supabase.from("profiles").update({ first_name: first, last_name: profile.last_name || last }).eq("id", user.id);
      }
    }
  } else if (tokenHash && type) {
    ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  }

  if (ok) return NextResponse.redirect(new URL(next, url.origin));
  if (code && next !== "/nueva-contrasena") {
    const msg = t("No se completó el inicio de sesión. Inténtalo de nuevo.");
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}&next=${encodeURIComponent(next)}`, url.origin));
  }
  const msg = t("El enlace venció o ya se usó. Pide uno nuevo.");
  return NextResponse.redirect(new URL(`/recuperar?error=${encodeURIComponent(msg)}`, url.origin));
}
