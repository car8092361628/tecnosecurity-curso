"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { tourSteps, type GuideRole } from "@/lib/guide";

export const START_TOUR_EVENT = "ts:start-tour";
const seenKey = (role: GuideRole) => `ts_tour_v1_${role}`;

type Box = { top: number; left: number; width: number; height: number };

/** El primer elemento visible con ese data-tour (el menú se repite en escritorio y en el celular). */
function findTarget(name: string): HTMLElement | null {
  const els = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`);
  for (const el of els) {
    if (el.closest("details:not([open])")) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

/**
 * Recorrido con globos sobre el menú. Aparece solo la primera vez que la persona entra con sesión
 * (se recuerda en este navegador) y se puede repetir desde /ayuda. Sin librerías externas.
 */
export function GuidedTour({ role }: { role: GuideRole }) {
  const pathname = usePathname();
  const steps = tourSteps(role);
  const [index, setIndex] = useState<number | null>(null);
  const [box, setBox] = useState<Box | null>(null);

  const close = useCallback(() => {
    setIndex(null);
    try {
      localStorage.setItem(seenKey(role), "1");
    } catch {}
  }, [role]);

  // Primera visita: espera un momento a que se pinte la página. No interrumpe el inicio de sesión ni el registro.
  useEffect(() => {
    if (pathname.startsWith("/login") || pathname.startsWith("/auth") || pathname.startsWith("/registro")) return;
    let seen = "1";
    try {
      seen = localStorage.getItem(seenKey(role)) ?? "";
    } catch {}
    if (seen) return;
    const t = setTimeout(() => setIndex(0), 900);
    return () => clearTimeout(t);
  }, [role, pathname]);

  useEffect(() => {
    const start = () => setIndex(0);
    window.addEventListener(START_TOUR_EVENT, start);
    return () => window.removeEventListener(START_TOUR_EVENT, start);
  }, []);

  const step = index === null ? null : steps[index];
  const target = step?.target;

  const measure = useCallback(() => {
    const el = target ? findTarget(target) : null;
    if (!el) return setBox(null);
    const r = el.getBoundingClientRect();
    setBox({ top: r.top, left: r.left, width: r.width, height: r.height });
  }, [target]);

  useEffect(() => {
    if (!target) return;
    findTarget(target)?.scrollIntoView({ block: "nearest" });
    const id = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [target, measure]);

  useEffect(() => {
    if (index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") setIndex((i) => (i === null ? i : Math.min(i + 1, steps.length - 1)));
      if (e.key === "ArrowLeft") setIndex((i) => (i === null ? i : Math.max(i - 1, 0)));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, steps.length, close]);

  if (!step || index === null) return null;

  const pad = 6;
  const last = index === steps.length - 1;
  const width = 300;
  // Globo debajo del elemento; si no se ve (menú de celular cerrado), en el centro de la pantalla.
  const popStyle: CSSProperties = box
    ? {
        top: box.top + box.height + pad + 10,
        left: Math.max(12, Math.min(box.left + box.width / 2 - width / 2, window.innerWidth - width - 12)),
        width,
      }
    : { top: "50%", left: "50%", transform: "translate(-50%, -50%)", width, maxWidth: "calc(100vw - 24px)" };

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {box ? (
        <div
          className="pointer-events-none fixed rounded-lg ring-2 ring-white transition-all duration-200"
          style={{
            top: box.top - pad,
            left: box.left - pad,
            width: box.width + pad * 2,
            height: box.height + pad * 2,
            boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.6)",
          }}
        />
      ) : (
        <div className="fixed inset-0 bg-slate-900/60" />
      )}
      <div className="fixed inset-0" onClick={close} aria-hidden />
      <div className="fixed rounded-xl bg-white p-4 text-slate-800 shadow-2xl" style={popStyle}>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Paso {index + 1} de {steps.length}
        </p>
        <h2 id="tour-title" className="mt-1 text-lg font-bold">{step.title}</h2>
        <p className="mt-1 text-sm text-slate-600">{step.body}</p>
        {!box && <p className="mt-2 text-xs text-slate-500">En el celular lo encuentra en el botón Menú.</p>}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button className="text-sm text-slate-500 hover:underline" onClick={close}>
            Saltar
          </button>
          <div className="flex gap-2">
            {index > 0 && (
              <button className="btn-secondary py-1" onClick={() => setIndex(index - 1)}>
                Anterior
              </button>
            )}
            <button className="btn py-1" onClick={() => (last ? close() : setIndex(index + 1))} autoFocus>
              {last ? "Terminar" : "Siguiente"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
