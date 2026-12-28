"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { GUIDE, GUIDE_ROLES, type GuideRole } from "@/lib/guide";
import { START_TOUR_EVENT } from "@/components/guided-tour";

const DONE_KEY = "ts_guia_v1";

function readDone(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Centro de ayuda: pestañas por rol, pasos que se marcan (guardados en este navegador), buscador y preguntas frecuentes. */
export function HelpCenter({ initialRole, loggedIn }: { initialRole: GuideRole; loggedIn: boolean }) {
  const [role, setRole] = useState<GuideRole>(initialRole);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");

  // Se lee al montar (localStorage no existe en el servidor).
  useEffect(() => {
    const id = requestAnimationFrame(() => setDone(readDone()));
    return () => cancelAnimationFrame(id);
  }, []);

  const toggle = (key: string) => {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(DONE_KEY, JSON.stringify([...next]));
      } catch {}
      return next;
    });
  };

  const changeRole = (r: GuideRole) => {
    setRole(r);
    const url = new URL(window.location.href);
    url.searchParams.set("rol", r);
    window.history.replaceState(null, "", url);
  };

  const track = GUIDE[role];
  const q = norm(query.trim());
  const sections = useMemo(
    () =>
      track.sections
        .map((s) => ({ ...s, steps: q ? s.steps.filter((st) => norm(`${st.title} ${st.body}`).includes(q)) : s.steps }))
        .filter((s) => s.steps.length > 0),
    [track, q],
  );
  const faqs = q ? track.faqs.filter((f) => norm(`${f.q} ${f.a}`).includes(q)) : track.faqs;

  const all = track.sections.flatMap((s) => s.steps.map((st) => `${role}:${st.id}`));
  const count = all.filter((k) => done.has(k)).length;
  const pct = Math.round((count / all.length) * 100);

  return (
    <div>
      <div role="tablist" aria-label="Elija su rol" className="flex flex-wrap gap-2">
        {GUIDE_ROLES.map((r) => (
          <button
            key={r}
            role="tab"
            aria-selected={r === role}
            onClick={() => changeRole(r)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${r === role ? "bg-brand-600 text-white" : "border border-slate-300 bg-white hover:bg-slate-50"}`}
          >
            {GUIDE[r].label}
          </button>
        ))}
      </div>

      <div className="card mt-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="text-xl font-bold">Guía para {track.label.toLowerCase()}</h2>
            <p className="mt-1 text-slate-600">{track.intro}</p>
          </div>
          {loggedIn && (
            <button className="btn-secondary" onClick={() => window.dispatchEvent(new CustomEvent(START_TOUR_EVENT))}>
              Ver recorrido del menú
            </button>
          )}
        </div>
        <div className="mt-4">
          <div className="flex justify-between text-sm">
            <span>{count} de {all.length} pasos marcados</span>
            <span className="font-semibold">{pct}%</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <label className="mt-5 block">
          <span className="sr-only">Buscar en la guía</span>
          <input className="input w-full" type="search" placeholder="Buscar: certificado, cupón, invitar…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      {sections.length === 0 && faqs.length === 0 && <p className="mt-6 text-slate-500">No encontramos nada con «{query}». Pruebe otra palabra o cambie de rol.</p>}

      {sections.map((s) => (
        <section key={s.title} className="mt-8">
          <h3 className="text-lg font-bold">
            <span className="mr-2 text-brand-600">{track.sections.findIndex((x) => x.title === s.title) + 1}.</span>
            {s.title}
          </h3>
          <ol className="mt-3 space-y-3">
            {s.steps.map((st) => {
              const key = `${role}:${st.id}`;
              const isDone = done.has(key);
              return (
                <li key={key} className={`flex items-start gap-3 rounded-xl border bg-white p-4 ${isDone ? "border-brand-600/40" : "border-slate-200"}`}>
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 shrink-0 accent-[var(--brand-from)]"
                    checked={isDone}
                    onChange={() => toggle(key)}
                    aria-label={`Marcar "${st.title}" como hecho`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold ${isDone ? "text-slate-500 line-through" : ""}`}>{st.title}</p>
                    <p className="mt-1 text-sm text-slate-600">{st.body}</p>
                    {st.href && (
                      <Link href={st.href} className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">
                        {st.link ?? "Abrir"} →
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}

      {faqs.length > 0 && (
        <section className="mt-10">
          <h3 className="text-lg font-bold">Preguntas frecuentes</h3>
          <div className="mt-3 space-y-2">
            {faqs.map((f) => (
              <details key={f.q} className="rounded-xl border border-slate-200 bg-white p-4">
                <summary className="cursor-pointer font-semibold">{f.q}</summary>
                <p className="mt-2 text-sm text-slate-600">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
