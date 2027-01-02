// Lo que el navegador necesita de la versión de Cloudflare: subir archivos y avisar de visitas y errores.
// Responde como supabase-js, así los componentes no cambian. La sesión viaja en las cookies del sitio.
const FILES_ROUTE = "/api/almacen";

type Options = { contentType?: string; upsert?: boolean };
async function upload(bucket: string, path: string, file: File, { contentType, upsert }: Options = {}) {
  const query = new URLSearchParams({ b: bucket, p: path, ...(upsert && { u: "1" }) });
  try {
    const res = await fetch(`${FILES_ROUTE}?${query}`, { method: "PUT", body: file, headers: { "Content-Type": contentType || "application/octet-stream" } });
    if (res.ok) return { data: { path }, error: null };
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    return { data: null, error: { message: error ?? `Error ${res.status}` } };
  } catch {
    return { data: null, error: { message: "Sin conexión" } };
  }
}

export const siteClient = {
  storage: {
    from: (bucket: string) => ({
      upload: (path: string, file: File, options?: Options) => upload(bucket, path, file, options),
      getPublicUrl: (path: string) => ({ data: { publicUrl: `/logos/${path}` } }),
    }),
  },
  rpc: async (name: string, args: Record<string, unknown>) => {
    await fetch("/api/avisos", { method: "POST", body: JSON.stringify({ name, args }), headers: { "Content-Type": "application/json" }, keepalive: true });
    return { data: null, error: null };
  },
};
