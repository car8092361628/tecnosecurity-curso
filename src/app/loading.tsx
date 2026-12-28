import { getT } from "@/i18n/server";

/** Se muestra mientras carga una página, para que no parezca que no pasa nada. */
export default async function Loading() {
  const { t } = await getT();
  return (
    <div className="mx-auto max-w-6xl px-4 py-10" aria-busy="true" aria-live="polite">
      <span className="sr-only">{t("Cargando…")}</span>
      <div className="animate-pulse space-y-4">
        <div className="h-8 w-1/3 rounded bg-slate-200" />
        <div className="h-4 w-2/3 rounded bg-slate-200" />
        <div className="grid gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-xl bg-slate-200" />)}
        </div>
      </div>
    </div>
  );
}
