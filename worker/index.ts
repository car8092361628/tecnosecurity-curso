import handler from "vinext/server/fetch-handler";
import { connectD1 } from "../src/lib/d1/conexion";
import { cleanRequest, cronRequest, hideFromSearch, isTestAddress, mainAddress } from "./request";

type Ctx = { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void };

/** Entrada del sitio en Cloudflare Workers: atiende las visitas y ejecuta las tareas diarias. */
const worker = {
  async fetch(request: Request, env: unknown, ctx: Ctx) {
    const moved = mainAddress(request, process.env.NEXT_PUBLIC_SITE_URL);
    if (moved) return moved;
    connectD1(env as never);
    const res = await handler.fetch(cleanRequest(request), env as never, ctx as never);
    return (env as { ENSAYO?: string }).ENSAYO === "1" || isTestAddress(request) ? hideFromSearch(res) : res;
  },

  async scheduled(event: { cron: string }, env: unknown, ctx: Ctx) {
    connectD1(env as never);
    const request = cronRequest(event.cron, process.env.NEXT_PUBLIC_SITE_URL, process.env.CRON_SECRET);
    const res = await handler.fetch(request, env as never, ctx as never);
    // Si falla, la ejecución queda marcada con error en el panel de Cloudflare.
    if (!res.ok) throw new Error(`Tarea ${new URL(request.url).pathname}: respuesta ${res.status}`);
  },
};

export default worker;
