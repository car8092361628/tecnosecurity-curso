import { openPublicFile } from "@/lib/archivos/almacen";
import { fileStore } from "@/lib/d1/conexion";

/** Logos de las empresas en la versión de Cloudflare. */
export async function GET(_request: Request, { params }: { params: Promise<{ tenant: string; file: string }> }) {
  const store = fileStore();
  if (!store) return new Response(null, { status: 404 });
  const { tenant, file } = await params;
  return openPublicFile(store.files, "tenant-logos", `${tenant}/${file}`);
}
