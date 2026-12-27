import type { DailyRow } from "@/lib/admin-panel";

type Metric = Exclude<keyof DailyRow, "day">;

const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("es", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Barras por día de una sola medida. Cada medida va en su propio gráfico (nunca dos escalas en uno).
 * Al pasar el cursor sobre una barra se ve el día y el valor.
 */
export function DailyChart({ rows, metric, label, color = "#257de0" }: { rows: DailyRow[]; metric: Metric; label: string; color?: string }) {
  const values = rows.map((r) => r[metric] ?? 0);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const W = 300;
  const H = 80;
  const slot = W / Math.max(rows.length, 1);
  const bar = Math.max(1, slot - 2);
  return (
    <figure className="card">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-slate-600">{label}</span>
        <span className="text-xl font-bold text-slate-900">{total.toLocaleString("es")}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-24 w-full" preserveAspectRatio="none" role="img" aria-label={`${label} por día`}>
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} stroke="#c2c2c2" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {rows.map((r, i) => {
          const v = r[metric] ?? 0;
          const h = v === 0 ? 0 : Math.max(2, (v / max) * (H - 4));
          return (
            <g key={r.day}>
              <rect x={i * slot} y="0" width={slot} height={H} fill="transparent">
                <title>{`${shortDay(r.day)}: ${v.toLocaleString("es")}`}</title>
              </rect>
              {h > 0 && (
                <rect x={i * slot + 1} y={H - h} width={bar} height={h} rx="1" fill={color} pointerEvents="none" />
              )}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-slate-500">
        <span>{rows[0] ? shortDay(rows[0].day) : ""}</span>
        <span>máx. {max === 1 && total === 0 ? 0 : max.toLocaleString("es")} por día</span>
        <span>{rows.at(-1) ? shortDay(rows.at(-1)!.day) : ""}</span>
      </div>
    </figure>
  );
}

/** Tabla con los mismos datos de los gráficos, para leerlos con exactitud. */
export function DailyTable({ rows }: { rows: DailyRow[] }) {
  return (
    <details className="card text-sm">
      <summary className="cursor-pointer font-semibold">Ver los datos por día en una tabla</summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-slate-500">
            <tr><th className="py-1 pr-3">Día</th><th className="pr-3">Visitas</th><th className="pr-3">Visitantes</th><th className="pr-3">Registros</th><th className="pr-3">Inscripciones</th><th className="pr-3">Lecciones</th><th>Errores</th></tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((r) => (
              <tr key={r.day} className="border-t border-slate-100">
                <td className="py-1 pr-3">{shortDay(r.day)}</td><td className="pr-3">{r.views}</td><td className="pr-3">{r.visitors}</td><td className="pr-3">{r.signups}</td><td className="pr-3">{r.enrollments}</td><td className="pr-3">{r.lessons_done}</td><td>{r.errors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Lista con barra de proporción (páginas, orígenes, dispositivos…). */
export function ShareList({ items, empty }: { items: { label: string; value: number; note?: string }[]; empty: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="space-y-2 text-sm">
      {items.map((i) => (
        <li key={i.label}>
          <div className="flex justify-between gap-3">
            <span className="truncate" title={i.label}>{i.label}</span>
            <span className="shrink-0 font-semibold">{i.value.toLocaleString("es")}{i.note && <span className="ml-1 font-normal text-slate-500">{i.note}</span>}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-slate-100">
            <div className="h-1.5 rounded-full bg-[#257de0]" style={{ width: `${(i.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
