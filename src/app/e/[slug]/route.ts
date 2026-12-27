import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_TENANT_SLUG, SITE_COOKIE } from "@/lib/tenant";

/**
 * Abre el sitio de una empresa en este mismo dominio: /e/acme → sitio de Acme.
 * Sirve mientras la empresa no tenga dominio propio. /e/<principal> vuelve a la plataforma principal.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/e/[slug]">) {
  const { slug } = await ctx.params;
  const nextParam = request.nextUrl.searchParams.get("next") ?? "/";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/";
  const response = NextResponse.redirect(new URL(next, request.url));

  if (slug === DEFAULT_TENANT_SLUG || !/^[a-z0-9-]+$/.test(slug)) {
    response.cookies.delete(SITE_COOKIE);
    return response;
  }
  const supabase = await createClient();
  const { data } = await supabase.from("tenants").select("slug, active").eq("slug", slug).maybeSingle<{ slug: string; active: boolean }>();
  if (!data?.active) {
    const notFound = NextResponse.redirect(new URL("/", request.url));
    notFound.cookies.delete(SITE_COOKIE);
    return notFound;
  }
  response.cookies.set(SITE_COOKIE, data.slug, { path: "/", httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 24 * 30 });
  return response;
}
