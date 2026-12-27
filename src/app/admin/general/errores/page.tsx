import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { LocalTime } from "@/components/local-time";
import { num, type AppError } from "@/lib/admin-panel";
import { deleteError, purgeOld, resolveAllErrors, setErrorResolved } from "../actions";

export const metadata = { title: "Errores" };

const STATES = { abiertos: "Sin resolver", resueltos: "Resueltos", todos: "Todos" } as const;
const SOURCES = { todos: "Navegador y servidor", navegador: "Navegador", servidor: "Servidor" } as const;

export default async function ErrorsPage({ searchParams }: PageProps<"/admin/general/errores">) {
  const { supabase } = await requireSuperAdmin();
  const sp = await searchParams;
  const state = (typeof sp.estado === "string" && sp.estado in STATES ? sp.estado : "abiertos") as keyof typeof STATES;
  const source = (typeof sp.origen === "string" && sp.origen in SOURCES ? sp.origen : "todos") as keyof typeof SOURCES;

  let query = supabase
    .from("app_errors")
    .select("id, source, message, digest, path, stack, user_agent, resolved, created_at, tenants(name)", { count: "exact" })
    .order("created_at", { ascending: false })
    .limit(100);
  if (state !== "todos") query = query.eq("resolved", state === "resueltos");
  if (source !== "todos") query = query.eq("source", source);
  const { data, count, error } = await query;
  const errors = (data ?? []) as unknown as AppError[];
  const here = `/admin/general/errores?estado=${state}&origen=${source}`;
  const link = (s: string, o: string) => `/admin/general/errores?estado=${s}&origen=${o}`;

  // Agrupa por mensaje para ver de un vistazo qué falla más.
  const groups = new Map<string, number>();
  for (const e of errors) groups.set(e.message, (groups.get(e.message) ?? 0) + 1);
  const top = [...groups.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 5);

  return (
    <div className="space-y-6">
      {typeof sp.ok === "string" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{sp.ok}</p>}
      {(typeof sp.error === "string" || error) && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{typeof sp.error === "string" ? sp.error : error?.message}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {Object.entries(STATES).map(([k, label]) => (
          <Link key={k} href={link(k, source)} className={`rounded-full px-3 py-1 text-sm font-semibold ${k === state ? "bg-brand-600 text-white" : "bg-white ring-1 ring-slate-200"}`}>{label}</Link>
        ))}
        <span className="mx-2 text-slate-300">|</span>
        {Object.entries(SOURCES).map(([k, label]) => (
          <Link key={k} href={link(state, k)} className={`rounded-full px-3 py-1 text-sm font-semibold ${k === source ? "bg-slate-800 text-white" : "bg-white ring-1 ring-slate-200"}`}>{label}</Link>
        ))}
        <div className="ml-auto flex gap-2">
          {state !== "resueltos" && errors.length > 0 && (
            <form action={resolveAllErrors}>
              <input type="hidden" name="back" value={here} />
              <button className="btn-light text-sm">Marcar todos como resueltos</button>
            </form>
          )}
          <form action={purgeOld}>
            <input type="hidden" name="back" value="/admin/general/errores" />
            <button className="btn-light text-sm" title="Quita visitas de más de 180 días y errores resueltos de más de 30 días">Limpiar datos antiguos</button>
          </form>
        </div>
      </div>

      <p className="text-sm text-slate-600">{num(count)} errores{count && count > 100 ? " (se muestran los 100 más recientes)" : ""}.</p>

      {top.length > 0 && (
        <div className="card">
          <h2 className="mb-2 font-bold">Los que más se repiten</h2>
          <ul className="space-y-1 text-sm">
            {top.map(([message, n]) => (
              <li key={message} className="flex justify-between gap-3"><span className="truncate">{message}</span><strong className="shrink-0">{n} veces</strong></li>
            ))}
          </ul>
        </div>
      )}

      {errors.length === 0 ? (
        <div className="card text-sm text-slate-500">No hay errores en esta vista.</div>
      ) : (
        <ul className="space-y-3">
          {errors.map((e) => (
            <li key={e.id} className={`card space-y-2 ${e.resolved ? "opacity-70" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className={`break-words font-semibold ${e.resolved ? "text-slate-700" : "text-red-700"}`}>{e.message}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    <span className={`mr-1 rounded px-1.5 py-0.5 font-semibold ${e.source === "servidor" ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700"}`}>{e.source}</span>
                    {e.path ?? "—"} · {e.tenants?.name ?? "Sin empresa"} · <LocalTime value={e.created_at} short />
                    {e.digest && <> · código <span className="font-mono">{e.digest}</span></>}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <form action={setErrorResolved}>
                    <input type="hidden" name="id" value={e.id} />
                    <input type="hidden" name="resolved" value={e.resolved ? "0" : "1"} />
                    <input type="hidden" name="back" value={here} />
                    <button className="btn-light text-xs">{e.resolved ? "Reabrir" : "Resuelto"}</button>
                  </form>
                  <form action={deleteError}>
                    <input type="hidden" name="id" value={e.id} />
                    <input type="hidden" name="back" value={here} />
                    <button className="rounded-lg px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">Quitar</button>
                  </form>
                </div>
              </div>
              {(e.stack || e.user_agent) && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-slate-600">Detalle técnico</summary>
                  {e.user_agent && <p className="mt-2 text-slate-500">Navegador: {e.user_agent}</p>}
                  {e.stack && <pre className="mt-2 max-h-64 overflow-auto rounded bg-slate-900 p-3 text-slate-100">{e.stack}</pre>}
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
