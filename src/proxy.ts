import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "@/lib/csp";
import { d1Binding } from "@/lib/d1/conexion";

/**
 * Renueva la sesión (de Supabase o de D1) en cada visita y guarda las cookies nuevas en la respuesta.
 * Sin esto, las páginas del servidor no pueden guardar la sesión renovada y el usuario queda
 * desconectado cuando vence (aproximadamente una hora después de entrar).
 */
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // Next lee la política de la solicitud y pone el código de un solo uso en sus propios scripts.
  const csp = contentSecurityPolicy(btoa(crypto.randomUUID()), {
    supabaseUrl: url,
    dev: process.env.NODE_ENV === "development",
    preview: process.env.VERCEL_ENV === "preview",
  });
  request.headers.set("Content-Security-Policy", csp);
  const next = () => {
    const res = NextResponse.next({ request });
    res.headers.set("Content-Security-Policy", csp);
    return res;
  };
  let response = next();
  const binding = d1Binding();
  if (binding) {
    const { renewSession } = await import("@/lib/cuentas/sitio");
    const renewed = await renewSession(binding, request);
    if (!renewed.length) return response;
    renewed.forEach(({ name, value }) => request.cookies.set(name, value));
    response = next();
    renewed.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
    return response;
  }
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = next();
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // Lee (y si venció, renueva) la sesión. No se debe poner código entre crear el cliente y esta llamada.
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  // Todo menos archivos estáticos e imágenes.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|logo.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)"],
};
