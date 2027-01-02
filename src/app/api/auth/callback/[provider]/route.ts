import { NextResponse, type NextRequest } from "next/server";
import { d1Binding } from "@/lib/d1/conexion";

/** Vuelta de Google cuando las cuentas están en D1. Con Supabase la vuelta es /auth/confirm y esto no existe. */
export async function GET(request: NextRequest) {
  const binding = d1Binding();
  if (!binding) return new NextResponse(null, { status: 404 });
  const { oauthCallback } = await import("@/lib/cuentas/sitio");
  return oauthCallback(binding, request);
}
