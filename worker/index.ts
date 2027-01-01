import handler from "vinext/server/fetch-handler";
import { cleanRequest, cronRequest } from "./request";

type Ctx = { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void };

/** Entrada del sitio en Cloudflare Workers: atiende las visitas y ejecuta las tareas diarias. */
const worker = {
  fetch(request: Request, env: unknown, ctx: Ctx) {
    return handler.fetch(cleanRequest(request), env as never, ctx as never);
  },

  async scheduled(event: { cron: string }, env: unknown, ctx: Ctx) {
    const request = cronRequest(event.cron, process.env.NEXT_PUBLIC_SITE_URL, process.env.CRON_SECRET);
    const res = await handler.fetch(request, env as never, ctx as never);
    // Si falla, la ejecución queda marcada con error en el panel de Cloudflare.
    if (!res.ok) throw new Error(`Tarea ${new URL(request.url).pathname}: respuesta ${res.status}`);
  },
};

export default worker;
