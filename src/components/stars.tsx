import { getT } from "@/i18n/server";

/** Estrellas de 0 a 5 (admite medias) con el número al lado. */
export async function Stars({ value, count, size = "text-sm" }: { value: number | null; count?: number; size?: string }) {
  const { t } = await getT();
  const v = value ?? 0;
  return (
    <span className={`inline-flex items-center gap-1 ${size}`} aria-label={value ? t("{n} de 5 estrellas", { n: v }) : t("Sin reseñas")}>
      {value !== null && <strong className="text-amber-700">{v.toFixed(1)}</strong>}
      <span aria-hidden="true" className="tracking-tight">
        {[1, 2, 3, 4, 5].map((i) => (
          <span key={i} className={v >= i - 0.25 ? "text-amber-500" : v >= i - 0.75 ? "text-amber-300" : "text-slate-300"}>★</span>
        ))}
      </span>
      {count !== undefined && <span className="text-slate-500">({count})</span>}
    </span>
  );
}
