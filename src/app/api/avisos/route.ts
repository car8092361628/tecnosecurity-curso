import { NextResponse, type NextRequest } from "next/server";
import { d1Binding } from "@/lib/d1/conexion";
import { fromThisSite } from "@/lib/mismo-sitio";
import { createClient } from "@/lib/supabase/server";

const MAX_BYTES = 20_000;

/** Visitas y errores que avisa el navegador en la versión de Cloudflare. En Vercel van directo a Supabase. */
export async function POST(request: NextRequest) {
  if (!d1Binding()) return new NextResponse(null, { status: 404 });
  if (!fromThisSite(request.headers)) return new NextResponse(null, { status: 403 });
  if (!(Number(request.headers.get("content-length")) <= MAX_BYTES)) return new NextResponse(null, { status: 413 });
  const { name, args } = ((await request.json().catch(() => null)) ?? {}) as { name?: unknown; args?: Record<string, unknown> };
  if ((name !== "track_view" && name !== "log_error") || typeof args !== "object" || args === null) return new NextResponse(null, { status: 400 });
  const values = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === "string" ? value : null]));
  const { error } = await (await createClient()).rpc(name, values);
  if (error) console.error(`${name} failed`, error.message);
  return new NextResponse(null, { status: error ? 500 : 204 });
}
