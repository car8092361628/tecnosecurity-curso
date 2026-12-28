import Link from "next/link";
import { AiTranslateButton } from "@/components/ai-translate-button";
import { RichText } from "@/components/rich-text";
import { RichTextEditor } from "@/components/rich-text-editor";
import { isLang, LANG_NAME, type Lang } from "@/i18n/config";
import { requireCourseEditor, type EditorArea } from "@/lib/auth";
import {
  asList, batchItems, itemKey, itemStatus, loadSourceItems, loadTranslationRows, sourceLang, targetLangs,
  type ItemStatus, type SourceItem, type TranslationRow,
} from "@/lib/course-translations";
import { isAiConfigured } from "@/lib/translate-ai";
import { publishTranslation, saveTranslation } from "@/lib/translation-actions";

const FIELD_LABEL: Record<string, string> = {
  title: "Título",
  summary: "Resumen corto",
  description: "Descripción completa",
  what_you_learn: "Qué aprenderás (una idea por línea)",
  requirements: "Requisitos (uno por línea)",
  text: "Contenido",
  instructions: "Instrucciones para el alumno",
  prompt: "Pregunta",
};
const RICH = new Set(["description", "text"]);
const LONG = new Set(["what_you_learn", "requirements", "instructions", "prompt"]);
const STATUS: Record<ItemStatus, { label: string; className: string }> = {
  missing: { label: "Sin traducir", className: "bg-slate-100 text-slate-600" },
  draft: { label: "Por revisar", className: "bg-amber-100 text-amber-800" },
  outdated: { label: "El original cambió", className: "bg-red-50 text-red-700" },
  reviewed: { label: "Revisado", className: "bg-brand-50 text-brand-700" },
};
// Un bloque muestra el estado que más atención necesita.
const URGENCY: ItemStatus[] = ["outdated", "draft", "missing", "reviewed"];
const QUESTIONS_PER_BLOCK = 10;

/** "inglés", "portugués"… para los textos del panel, que está en español. */
const spanishName = (l: Lang) => new Intl.DisplayNames(["es"], { type: "language" }).of(l) ?? LANG_NAME[l];

type Entry = { item: SourceItem; row: TranslationRow | undefined; status: ItemStatus };
type Block = { id: string; title: string; entries: Entry[] };

function buildBlocks(entries: Entry[]): Block[] {
  const of = (...kinds: string[]) => entries.filter((e) => kinds.includes(e.item.kind));
  const lessonTitle = new Map(of("lesson").map((e) => [e.item.id, String(e.item.source.title)]));
  const questions = of("question");
  const blocks: Block[] = [
    { id: "ficha", title: "Ficha del curso", entries: of("course") },
    { id: "temario", title: "Títulos de secciones y lecciones", entries: of("section", "lesson") },
    ...of("content").map((e) => ({ id: `leccion-${e.item.id}`, title: `Lección: ${lessonTitle.get(e.item.id) ?? ""}`, entries: [e] })),
    { id: "examen", title: "Examen: título e instrucciones", entries: of("exam") },
  ];
  for (let i = 0; i < questions.length; i += QUESTIONS_PER_BLOCK) {
    const part = questions.slice(i, i + QUESTIONS_PER_BLOCK);
    blocks.push({ id: `preguntas-${i + 1}`, title: `Preguntas ${i + 1} a ${i + part.length}`, entries: part });
  }
  return blocks.filter((b) => b.entries.length);
}

function Badge({ status }: { status: ItemStatus }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[status].className}`}>{STATUS[status].label}</span>;
}

function Fields({ entry }: { entry: Entry }) {
  const { item, row } = entry;
  const key = itemKey(item.kind, item.id);
  return (
    <>
      <input type="hidden" name="item" value={JSON.stringify({ kind: item.kind, id: item.id, source: item.source })} />
      {Object.entries(item.source).map(([field, original]) => {
        const name = `${key}:${field}`;
        if (Array.isArray(original)) {
          const values = asList(row?.data[field]);
          return (
            <div key={field} className="space-y-2">
              <p className="label">Opciones, en el mismo orden</p>
              {original.map((o, i) => (
                <div key={i} className="grid items-center gap-1 md:grid-cols-2 md:gap-4">
                  <p className="text-sm text-slate-600">{o}</p>
                  <input className="input" name={name} defaultValue={values[i] ?? ""} aria-label={`Traducción de la opción ${i + 1}: ${o}`} />
                </div>
              ))}
            </div>
          );
        }
        if (!original.trim()) return null;
        const value = String(row?.data[field] ?? "");
        const rows = Math.min(16, Math.max(3, original.split("\n").length + 1, Math.ceil(original.length / 55) + 1));
        return (
          <div key={field} className="grid gap-1 md:grid-cols-2 md:gap-4">
            <div>
              <p className="label">{FIELD_LABEL[field]} (original)</p>
              {RICH.has(field) ? (
                <div className="max-h-96 overflow-y-auto rounded-lg bg-slate-50 p-3"><RichText text={original} /></div>
              ) : (
                <p className="whitespace-pre-line rounded-lg bg-slate-50 p-2 text-sm text-slate-700">{original}</p>
              )}
            </div>
            <div>
              <p className="label">Traducción</p>
              {RICH.has(field) ? (
                <RichTextEditor name={name} rows={rows} defaultValue={value} />
              ) : LONG.has(field) ? (
                <textarea className="input" name={name} rows={rows} defaultValue={value} aria-label={`Traducción: ${FIELD_LABEL[field]}`} />
              ) : (
                <input className="input" name={name} defaultValue={value} maxLength={400} aria-label={`Traducción: ${original}`} />
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}

/** Pantalla de idiomas de un curso: borrador con IA, revisión a mano y publicación por idioma. */
export async function TranslationEditor({ courseId, area, sp }: { courseId: string; area: EditorArea; sp: Record<string, string | string[] | undefined> }) {
  const { supabase, course, base } = await requireCourseEditor(courseId, area);
  const { data: info } = await supabase.from("courses").select("language").eq("id", course.id).maybeSingle();
  const targets = targetLangs(info?.language);
  const lang = isLang(sp.lang) && targets.includes(sp.lang) ? sp.lang : targets[0];
  const [sources, { rows, missingTables }, { data: langs }] = await Promise.all([
    loadSourceItems(supabase, course.id),
    loadTranslationRows(supabase, course.id, lang),
    supabase.from("course_translations").select("lang, published").eq("course_id", course.id),
  ]);
  const live = new Set((langs ?? []).filter((l) => l.published).map((l) => l.lang));
  const published = live.has(lang);
  const entries: Entry[] = sources.map((item) => {
    const row = rows.get(itemKey(item.kind, item.id));
    return { item, row, status: itemStatus(item, row) };
  });
  const count = (s: ItemStatus) => entries.filter((e) => e.status === s).length;
  const pending = entries.filter((e) => e.status === "missing" || e.status === "outdated").map((e) => e.item);
  const blocks = buildBlocks(entries);
  const hidden = (
    <>
      <input type="hidden" name="course_id" value={course.id} />
      <input type="hidden" name="area" value={area} />
      <input type="hidden" name="lang" value={lang} />
    </>
  );

  return (
    <div className="space-y-6">
      <div>
        <Link href={base} className="text-sm text-slate-500 hover:underline">← {course.title}</Link>
        <h1 className="text-2xl font-bold">Idiomas del curso</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          El original está en {spanishName(sourceLang(info?.language))}. Cada alumno ve el curso en su idioma y, donde falte una traducción, ve el original. Los videos, los archivos y el certificado no cambian.
        </p>
      </div>
      {missingTables && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Falta ejecutar supabase/idiomas-cursos.sql en la base de datos. Hasta entonces no se pueden guardar traducciones.</p>}
      {sp.ok === "1" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Traducción guardada y marcada como revisada.</p>}
      {sp.ok === "publicado" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Idioma publicado. Los alumnos ya ven los textos revisados.</p>}
      {sp.ok === "retirado" && <p className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">Idioma retirado. Los alumnos ven el original y tus traducciones siguen guardadas.</p>}
      {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <nav className="flex flex-wrap gap-2" aria-label="Idioma de la traducción">
        {targets.map((l) => (
          <Link key={l} href={`${base}/idiomas?lang=${l}`} aria-current={l === lang ? "page" : undefined} className={`rounded-full border px-4 py-1.5 text-sm ${l === lang ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-slate-200 bg-white hover:border-brand-400"}`}>
            {LANG_NAME[l]}{live.has(l) ? " · publicado" : ""}
          </Link>
        ))}
      </nav>

      <section className="card space-y-4">
        <p className="text-sm text-slate-700">
          <strong>{count("reviewed")} de {entries.length}</strong> textos revisados
          {count("draft") > 0 && <> · {count("draft")} por revisar</>}
          {count("outdated") > 0 && <> · {count("outdated")} con el original cambiado</>}
          {count("missing") > 0 && <> · {count("missing")} sin traducir</>}
        </p>
        <div className="flex flex-wrap items-start gap-3">
          {pending.length > 0 && !missingTables && isAiConfigured() && (
            <AiTranslateButton courseId={course.id} lang={lang} langName={spanishName(lang)} batches={batchItems(pending).map((b) => b.map((i) => itemKey(i.kind, i.id)))} />
          )}
          <form action={publishTranslation}>
            {hidden}
            <input type="hidden" name="published" value={published ? "0" : "1"} />
            <button className="btn-secondary" disabled={missingTables}>{published ? "Retirar este idioma" : "Publicar este idioma"}</button>
          </form>
        </div>
        <p className="text-xs text-slate-500">
          {isAiConfigured()
            ? "La IA solo completa lo que falta o cambió, y lo deja por revisar. Guarda lo que estés escribiendo antes de usarla."
            : "Por ahora la traducción es a mano: falta la clave de la IA (ANTHROPIC_API_KEY)."}{" "}
          Los alumnos solo ven textos revisados. Una pregunta de examen cuyo original cambió vuelve a verse en el idioma original hasta que la revises.
        </p>
      </section>

      {blocks.map((b) => {
        const status = URGENCY.find((s) => b.entries.some((e) => e.status === s))!;
        // Al llegar un borrador nuevo de la IA, el bloque se vuelve a dibujar con él.
        const version = b.entries.map((e) => e.row?.updated_at ?? "").join("|");
        return (
          <details key={`${lang}:${b.id}:${version}`} id={b.id} className="card" open={b.id === "ficha"}>
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 font-semibold">
              <span className="flex-1">{b.title}</span>
              <Badge status={status} />
            </summary>
            <form action={saveTranslation} className="mt-4 space-y-5">
              {hidden}
              <input type="hidden" name="block" value={b.id} />
              {b.entries.map((e) => (
                <div key={itemKey(e.item.kind, e.item.id)} className={b.entries.length > 1 ? "space-y-3 border-b border-slate-100 pb-4" : "space-y-4"}>
                  <Fields entry={e} />
                </div>
              ))}
              <div className="flex justify-end"><button className="btn" disabled={missingTables}>Guardar como revisado</button></div>
            </form>
          </details>
        );
      })}
    </div>
  );
}
