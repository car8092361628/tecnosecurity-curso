"use client";

import { useState } from "react";

type Item = { id: string; title: string; section_id: string | null };
type Section = { id: string; title: string };
type Drag = { type: "lesson"; id: string } | { type: "section"; id: string } | null;

/**
 * Ordena el temario arrastrando: lecciones dentro y entre secciones, y secciones completas.
 * También tiene botones ↑ ↓ para quien no puede arrastrar (teclado o celular).
 */
export function CurriculumSorter({
  sections: initialSections,
  lessons: initialLessons,
  action,
  hidden,
}: {
  sections: Section[];
  lessons: Item[];
  action: (formData: FormData) => void | Promise<void>;
  hidden: { course_id: string; area: string };
}) {
  const [sections, setSections] = useState(initialSections);
  const [lessons, setLessons] = useState(initialLessons);
  const [drag, setDrag] = useState<Drag>(null);
  const [dirty, setDirty] = useState(false);

  const groups: { id: string | null; title: string }[] = [
    ...(lessons.some((l) => !l.section_id) || sections.length === 0 ? [{ id: null, title: "Sin sección" }] : []),
    ...sections.map((s) => ({ id: s.id as string | null, title: s.title })),
  ];

  function moveLesson(id: string, toSection: string | null, beforeId: string | null) {
    setLessons((prev) => {
      const item = prev.find((l) => l.id === id);
      if (!item || id === beforeId) return prev;
      const rest = prev.filter((l) => l.id !== id);
      const moved = { ...item, section_id: toSection };
      let idx = beforeId ? rest.findIndex((l) => l.id === beforeId) : -1;
      if (idx < 0) {
        // Al final de la sección destino.
        const lastInGroup = rest.map((l, i) => (l.section_id === toSection ? i : -1)).filter((i) => i >= 0).pop();
        idx = lastInGroup === undefined ? rest.length : lastInGroup + 1;
      }
      return [...rest.slice(0, idx), moved, ...rest.slice(idx)];
    });
    setDirty(true);
  }

  function moveSection(id: string, beforeId: string | null) {
    setSections((prev) => {
      const item = prev.find((s) => s.id === id);
      if (!item || id === beforeId) return prev;
      const rest = prev.filter((s) => s.id !== id);
      const idx = beforeId ? rest.findIndex((s) => s.id === beforeId) : rest.length;
      return [...rest.slice(0, idx), item, ...rest.slice(idx)];
    });
    setDirty(true);
  }

  function step(id: string, dir: -1 | 1) {
    const item = lessons.find((l) => l.id === id);
    if (!item) return;
    const same = lessons.filter((l) => l.section_id === item.section_id);
    const i = same.findIndex((l) => l.id === id);
    const target = same[i + dir];
    if (target) {
      moveLesson(id, item.section_id, dir === -1 ? target.id : same[i + 2]?.id ?? null);
      return;
    }
    // Pasa a la sección anterior o siguiente.
    const gi = groups.findIndex((g) => g.id === item.section_id);
    const g = groups[gi + dir];
    if (!g) return;
    const inTarget = lessons.filter((l) => l.section_id === g.id);
    moveLesson(id, g.id, dir === 1 ? inTarget[0]?.id ?? null : null);
  }

  function stepSection(id: string, dir: -1 | 1) {
    const i = sections.findIndex((s) => s.id === id);
    const j = i + dir;
    if (j < 0 || j >= sections.length) return;
    moveSection(id, dir === -1 ? sections[j].id : sections[j + 1]?.id ?? null);
  }

  const order = JSON.stringify({ sections: sections.map((s) => s.id), lessons: lessons.map((l) => ({ id: l.id, section_id: l.section_id })) });

  return (
    <form action={action} className="card">
      <input type="hidden" name="course_id" value={hidden.course_id} />
      <input type="hidden" name="area" value={hidden.area} />
      <input type="hidden" name="order" value={order} />
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-bold">Ordenar temario</h3>
          <p className="text-sm text-slate-500">Arrastra las lecciones o las secciones, o usa las flechas.</p>
        </div>
        <button className="btn" disabled={!dirty}>{dirty ? "Guardar orden" : "Orden guardado"}</button>
      </div>
      <div className="mt-4 space-y-3">
        {groups.map((g) => (
          <div
            key={g.id ?? "none"}
            draggable={!!g.id}
            onDragStart={(e) => { if (g.id && (e.target as HTMLElement).dataset.kind === "section") setDrag({ type: "section", id: g.id }); }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag?.type === "lesson") moveLesson(drag.id, g.id, null);
              if (drag?.type === "section" && g.id) moveSection(drag.id, g.id);
              setDrag(null);
            }}
            data-kind="section"
            className={`rounded-lg border p-3 ${drag ? "border-dashed border-brand-600/50" : "border-slate-200"} ${g.id ? "bg-slate-50" : ""}`}
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              {g.id && <span className="cursor-grab text-slate-400" aria-hidden="true">⠿</span>}
              <span className="flex-1">{g.title}</span>
              {g.id && (
                <>
                  <button type="button" aria-label="Subir sección" className="px-1 text-slate-500 hover:text-brand-700" onClick={() => stepSection(g.id!, -1)}>↑</button>
                  <button type="button" aria-label="Bajar sección" className="px-1 text-slate-500 hover:text-brand-700" onClick={() => stepSection(g.id!, 1)}>↓</button>
                </>
              )}
            </div>
            <ul className="mt-2 space-y-1">
              {lessons.filter((l) => l.section_id === g.id).map((l) => (
                <li
                  key={l.id}
                  draggable
                  onDragStart={(e) => { e.stopPropagation(); setDrag({ type: "lesson", id: l.id }); }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (drag?.type === "lesson") moveLesson(drag.id, g.id, l.id);
                    setDrag(null);
                  }}
                  onDragEnd={() => setDrag(null)}
                  className={`flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-sm ${drag?.type === "lesson" && drag.id === l.id ? "opacity-40" : ""}`}
                >
                  <span className="cursor-grab text-slate-400" aria-hidden="true">⠿</span>
                  <span className="flex-1">{l.title}</span>
                  <button type="button" aria-label={`Subir ${l.title}`} className="px-1 text-slate-500 hover:text-brand-700" onClick={() => step(l.id, -1)}>↑</button>
                  <button type="button" aria-label={`Bajar ${l.title}`} className="px-1 text-slate-500 hover:text-brand-700" onClick={() => step(l.id, 1)}>↓</button>
                </li>
              ))}
              {!lessons.some((l) => l.section_id === g.id) && <li className="px-3 py-2 text-xs text-slate-400">Suelta aquí una lección</li>}
            </ul>
          </div>
        ))}
      </div>
    </form>
  );
}
