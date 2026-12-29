import { NextResponse, type NextRequest } from "next/server";
import { contentMatchesName, HEAD_BYTES } from "@/lib/file-check";
import { createClient } from "@/lib/supabase/server";

const BUCKETS = ["course-files", "submissions", "application-files", "academic-files"];
const text = (message: string, status: number) => new NextResponse(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

/**
 * Descarga de archivos privados. Supabase decide si quien pide puede verlo (con su propia sesión); aquí se
 * comprueba que el contenido corresponda al nombre y se entrega siempre como descarga, nunca abierto en el sitio.
 */
export async function GET(request: NextRequest) {
  const bucket = request.nextUrl.searchParams.get("b") ?? "";
  const path = request.nextUrl.searchParams.get("p") ?? "";
  const name = path.split("/").pop() ?? "";
  if (!BUCKETS.includes(bucket) || !name) return text("Archivo no encontrado.", 404);

  const supabase = await createClient();
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 60, { download: name });
  if (!data?.signedUrl) return text("Archivo no encontrado o sin permiso para verlo.", 404);

  const res = await fetch(data.signedUrl, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, cache: "no-store" });
  if (!res.ok || !res.body) return text("No se pudo abrir el archivo. Intenta de nuevo.", 502);
  // Se leen solo los primeros bytes, aunque el almacenamiento ignore el rango y mande todo.
  const reader = res.body.getReader();
  let head = new Uint8Array();
  while (head.length < HEAD_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const joined = new Uint8Array(head.length + value.length);
    joined.set(head);
    joined.set(value, head.length);
    head = joined;
  }
  await reader.cancel();

  if (!contentMatchesName(name, head.subarray(0, HEAD_BYTES))) {
    console.warn(`file content does not match its name: ${bucket}`);
    return text("Por seguridad no se descargó: el contenido de este archivo no corresponde a su tipo. Pide a quien lo subió que lo envíe de nuevo.", 415);
  }
  const redirect = NextResponse.redirect(data.signedUrl);
  redirect.headers.set("Cache-Control", "no-store");
  return redirect;
}
