"use client";

import { useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

type Action = { label: string; title: string; block?: boolean; run: (sel: string) => { text: string; select?: [number, number] } };

const wrap = (mark: string, placeholder: string) => (sel: string) => {
  const inner = sel || placeholder;
  return { text: `${mark}${inner}${mark}`, select: [mark.length, mark.length + inner.length] as [number, number] };
};
const linePrefix = (prefix: (i: number) => string, placeholder: string) => (sel: string) => {
  const lines = (sel || placeholder).split("\n");
  return { text: lines.map((l, i) => `${prefix(i)}${l}`).join("\n") };
};

const ACTIONS: Action[] = [
  { label: "B", title: "Negrita", run: wrap("**", "texto en negrita") },
  { label: "I", title: "Cursiva", run: wrap("_", "texto en cursiva") },
  { label: "T", title: "Subtítulo", block: true, run: linePrefix(() => "## ", "Subtítulo") },
  { label: "•", title: "Lista con viñetas", block: true, run: linePrefix(() => "- ", "Elemento") },
  { label: "1.", title: "Lista numerada", block: true, run: linePrefix((i) => `${i + 1}. `, "Paso") },
  { label: "☑", title: "Lista de verificación", block: true, run: linePrefix(() => "- [ ] ", "Tarea") },
  { label: "❝", title: "Cita o nota destacada", block: true, run: linePrefix(() => "> ", "Nota importante") },
  {
    label: "🔗",
    title: "Enlace",
    run: (sel) => {
      const text = sel || "texto del enlace";
      return { text: `[${text}](https://)`, select: [text.length + 3, text.length + 11] };
    },
  },
  {
    label: "🖼",
    title: "Imagen (pegue un enlace https a la imagen)",
    run: (sel) => ({ text: `![${sel || "descripción"}](https://)`, select: [(sel || "descripción").length + 4, (sel || "descripción").length + 12] }),
  },
  { label: "</>", title: "Código o comando", run: wrap("`", "comando") },
  { label: "▦", title: "Tabla", run: () => ({ text: "\n| Columna 1 | Columna 2 |\n| --- | --- |\n| Dato | Dato |\n" }) },
  { label: "—", title: "Línea separadora", run: () => ({ text: "\n\n---\n\n" }) },
];

/** Área de texto con barra de formato (Markdown) y vista previa. Se envía en el formulario con `name`. */
export function RichTextEditor({ name, defaultValue = "", rows = 8, placeholder }: { name: string; defaultValue?: string; rows?: number; placeholder?: string }) {
  const [value, setValue] = useState(defaultValue);
  const [preview, setPreview] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  function apply(action: Action) {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const result = action.run(value.slice(start, end));
    // Los bloques (listas, subtítulos, citas) empiezan siempre en una línea nueva
    const lead = action.block && start > 0 && value[start - 1] !== "\n" ? "\n" : "";
    const text = lead + result.text;
    const select = result.select ? ([result.select[0] + lead.length, result.select[1] + lead.length] as [number, number]) : undefined;
    const next = value.slice(0, start) + text + value.slice(end);
    setValue(next);
    requestAnimationFrame(() => {
      el.focus();
      if (select) el.setSelectionRange(start + select[0], start + select[1]);
      else el.setSelectionRange(start + text.length, start + text.length);
    });
  }

  return (
    <div className="rounded-lg border border-slate-300 bg-white focus-within:border-brand-500">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 p-1.5">
        {ACTIONS.map((a) => (
          <button
            key={a.title}
            type="button"
            title={a.title}
            aria-label={a.title}
            disabled={preview}
            onClick={() => apply(a)}
            className={`min-w-8 rounded px-2 py-1 text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-40 ${a.label === "B" ? "font-bold" : a.label === "I" ? "italic" : ""}`}
          >
            {a.label}
          </button>
        ))}
        <span className="ml-auto flex rounded-md bg-slate-100 p-0.5 text-xs font-semibold">
          <button type="button" onClick={() => setPreview(false)} className={`rounded px-2 py-1 ${!preview ? "bg-white shadow-sm" : "text-slate-500"}`}>Escribir</button>
          <button type="button" onClick={() => setPreview(true)} className={`rounded px-2 py-1 ${preview ? "bg-white shadow-sm" : "text-slate-500"}`}>Vista previa</button>
        </span>
      </div>
      <textarea
        ref={ref}
        name={name}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        className={`block w-full resize-y rounded-b-lg border-0 p-3 font-mono text-sm outline-none ${preview ? "hidden" : ""}`}
      />
      {preview && (
        <div className="rich-text min-h-32 p-3">
          {value.trim() ? (
            <Markdown remarkPlugins={[remarkGfm, remarkBreaks]}>{value}</Markdown>
          ) : (
            <p className="text-slate-400">Nada que mostrar todavía.</p>
          )}
        </div>
      )}
    </div>
  );
}
