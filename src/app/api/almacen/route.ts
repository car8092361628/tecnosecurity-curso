import { NextResponse, type NextRequest } from "next/server";
import { openSignedFile, saveFile } from "@/lib/archivos/almacen";
import { fileStore } from "@/lib/d1/conexion";
import { fromThisSite } from "@/lib/mismo-sitio";

/** Archivos de la versión de Cloudflare. En Vercel se suben y se abren en Supabase, y esta ruta no existe. */
const missing = () => new NextResponse(null, { status: 404 });

/** Abre un archivo privado con un enlace firmado. */
export async function GET(request: NextRequest) {
  const store = fileStore();
  return store ? openSignedFile(store, request.nextUrl.searchParams, request.headers.get("range")) : missing();
}

/** Sube un archivo desde el navegador, con la sesión de la persona. */
export async function PUT(request: NextRequest) {
  const store = fileStore();
  if (!store) return missing();
  if (!fromThisSite(request.headers)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const { siteSession } = await import("@/lib/cuentas/sitio");
  const actor = await (await siteSession(store.binding)).actor();
  const query = request.nextUrl.searchParams;
  const { error } = await saveFile(store, {
    bucket: query.get("b") ?? "",
    path: query.get("p") ?? "",
    replace: query.get("u") === "1",
    type: request.headers.get("content-type") ?? "",
    size: /^\d+$/.test(request.headers.get("content-length") ?? "") ? Number(request.headers.get("content-length")) : NaN,
    body: request.body,
  }, actor);
  return error ? NextResponse.json({ error: error.message }, { status: Number(error.statusCode) }) : NextResponse.json({ ok: true });
}
