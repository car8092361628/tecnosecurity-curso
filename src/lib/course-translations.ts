import type { SupabaseClient } from "@supabase/supabase-js";
import { LANGS, type Lang } from "@/i18n/config";
import { orderCurriculum } from "@/lib/curriculum";

/**
 * Traducciones de los cursos (supabase/idiomas-cursos.sql). El curso es uno solo; cada idioma guarda
 * sus textos aparte y, donde falta uno, el alumno ve el original.
 */
export type ItemKind = "course" | "section" | "lesson" | "content" | "exam" | "question";
export type ItemData = Record<string, string | string[]>;
/** Un texto traducible del curso, con su original. */
export type SourceItem = { kind: ItemKind; id: string; source: ItemData };
export type TranslationRow = { kind: ItemKind; item_id: string; source: ItemData; data: ItemData; reviewed: boolean; updated_at: string };
export type ItemStatus = "missing" | "draft" | "outdated" | "reviewed";

export const ITEM_FIELDS: Record<ItemKind, readonly string[]> = {
  course: ["title", "summary", "description", "what_you_learn", "requirements"],
  section: ["title"],
  lesson: ["title"],
  content: ["text"],
  exam: ["title", "instructions"],
  question: ["prompt", "options"],
};
export const isItemKind = (v: unknown): v is ItemKind => typeof v === "string" && Object.hasOwn(ITEM_FIELDS, v);

export const itemKey = (kind: string, id: string) => `${kind}:${id}`;
export const asList = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const hasText = (v: string | string[] | undefined) => asList(v).some((s) => s.trim());

/** Idioma original del curso, según el campo libre "Idioma" del editor. Si no se reconoce, español. */
export function sourceLang(language: string | null | undefined): Lang {
  const v = (language ?? "").trim().toLowerCase();
  if (/^(ing|eng)/.test(v)) return "en";
  if (/^port/.test(v)) return "pt";
  if (/^fr/.test(v)) return "fr";
  return "es";
}
export const targetLangs = (language: string | null | undefined) => LANGS.filter((l) => l !== sourceLang(language));

/** Textos del curso que se pueden traducir, en el orden del temario. Solo para quien edita el curso. */
export async function loadSourceItems(supabase: SupabaseClient, courseId: string): Promise<SourceItem[]> {
  const [{ data: course }, { data: sections }, { data: lessons }, { data: exam }] = await Promise.all([
    supabase.from("courses").select("title, summary, description, what_you_learn, requirements").eq("id", courseId).maybeSingle(),
    supabase.from("sections").select("id, title, position").eq("course_id", courseId),
    supabase.from("lessons").select("id, title, content, position, section_id").eq("course_id", courseId),
    supabase.from("exams").select("id, title, instructions").eq("course_id", courseId).maybeSingle(),
  ]);
  if (!course) return [];
  const { data: questions } = exam
    ? await supabase.from("exam_questions").select("id, prompt, options").eq("exam_id", exam.id).order("position").order("created_at")
    : { data: [] };
  const { groups, flat } = orderCurriculum(sections ?? [], lessons ?? []);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const items: SourceItem[] = [
    { kind: "course", id: courseId, source: Object.fromEntries(ITEM_FIELDS.course.map((f) => [f, text((course as Record<string, unknown>)[f])])) },
    ...groups.flatMap((g) => (g.section ? [{ kind: "section" as const, id: g.section.id, source: { title: g.section.title } }] : [])),
    ...flat.map((l) => ({ kind: "lesson" as const, id: l.id, source: { title: l.title } })),
    ...flat.map((l) => ({ kind: "content" as const, id: l.id, source: { text: text(l.content) } })),
    ...(exam ? [{ kind: "exam" as const, id: exam.id, source: { title: text(exam.title), instructions: text(exam.instructions) } }] : []),
    ...(questions ?? []).map((q) => ({ kind: "question" as const, id: q.id, source: { prompt: q.prompt, options: q.options as string[] } })),
  ];
  return items.filter((i) => Object.values(i.source).some(hasText));
}

/** Traducciones guardadas de un idioma. `missingTables`: falta ejecutar idiomas-cursos.sql. */
export async function loadTranslationRows(supabase: SupabaseClient, courseId: string, lang: Lang) {
  // En páginas de 1000: es lo máximo que Supabase entrega por consulta.
  const rows = new Map<string, TranslationRow>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("course_translation_items")
      .select("kind, item_id, source, data, reviewed, updated_at")
      .eq("course_id", courseId)
      .eq("lang", lang)
      .order("kind")
      .order("item_id")
      .range(from, from + 999)
      .returns<TranslationRow[]>();
    if (error) return { rows, missingTables: true };
    for (const r of data ?? []) rows.set(itemKey(r.kind, r.item_id), r);
    if ((data ?? []).length < 1000) return { rows, missingTables: false };
  }
}

const sameText = (a: string | string[] | undefined, b: string | string[] | undefined) => JSON.stringify(asList(a)) === JSON.stringify(asList(b));

export function itemStatus(item: SourceItem, row: TranslationRow | undefined): ItemStatus {
  if (!row) return "missing";
  if (ITEM_FIELDS[item.kind].some((f) => !sameText(item.source[f], row.source[f]))) return "outdated";
  return row.reviewed ? "reviewed" : "draft";
}

/** Letras del original, para armar los pedidos a la IA y contar el límite diario. */
export const itemChars = (item: SourceItem) => Object.values(item.source).flatMap(asList).reduce((n, s) => n + s.length, 0);

export const BATCH_CHARS = 6000;
export const BATCH_ITEMS = 12;

/** Agrupa textos en pedidos cortos: así cada uno termina a tiempo y se ve el avance. */
export function batchItems(items: SourceItem[]): SourceItem[][] {
  const batches: SourceItem[][] = [];
  let size = 0;
  for (const item of items) {
    const chars = itemChars(item);
    const last = batches.at(-1);
    if (last && last.length < BATCH_ITEMS && size + chars <= BATCH_CHARS) {
      last.push(item);
      size += chars;
    } else {
      batches.push([item]);
      size = chars;
    }
  }
  return batches;
}

// --- Lo que ve el alumno ------------------------------------------------------------------------------

/** Texto traducido, o el original si falta. */
export const orOriginal = (translated: string | string[] | undefined, original: string) =>
  typeof translated === "string" && translated.trim() ? translated : original;

/**
 * Textos de un curso en el idioma de la visita: `text(kind, id, campo, original)`.
 * La base solo entrega lo revisado y publicado, y con los mismos permisos que el original.
 */
export async function courseText(supabase: SupabaseClient, course: { id: string; language: string | null }, lang: Lang, lessonId?: string) {
  const texts = new Map<string, ItemData>();
  if (lang !== sourceLang(course.language)) {
    const items = () => supabase.from("course_translation_items").select("kind, item_id, data").eq("course_id", course.id).eq("lang", lang).eq("reviewed", true);
    const [general, content] = await Promise.all([
      items().in("kind", ["course", "section", "lesson", "exam"]),
      lessonId ? items().eq("kind", "content").eq("item_id", lessonId) : Promise.resolve({ data: [] }),
    ]);
    for (const r of [...(general.data ?? []), ...(content.data ?? [])]) texts.set(itemKey(r.kind, r.item_id), r.data as ItemData);
  }
  return (kind: ItemKind, id: string, field: string, original: string | null) => orOriginal(texts.get(itemKey(kind, id))?.[field], original ?? "");
}

/** Título y resumen traducidos de una lista de cursos. */
export async function localizeCourses<T extends { id: string; title: string; language: string | null; summary?: string }>(
  supabase: SupabaseClient,
  lang: Lang,
  courses: T[],
): Promise<T[]> {
  const ids = [...new Set(courses.filter((c) => sourceLang(c.language) !== lang).map((c) => c.id))];
  if (!ids.length) return courses;
  const { data } = await supabase
    .from("course_translation_items")
    .select("item_id, title:data->>title, summary:data->>summary")
    .eq("kind", "course")
    .eq("lang", lang)
    .eq("reviewed", true)
    .in("course_id", ids)
    .returns<{ item_id: string; title: string | null; summary: string | null }[]>();
  const byId = new Map((data ?? []).map((r) => [r.item_id, r]));
  return courses.map((c) => {
    const tr = ids.includes(c.id) ? byId.get(c.id) : undefined;
    if (!tr) return c;
    return { ...c, title: orOriginal(tr.title ?? "", c.title), ...(c.summary === undefined ? {} : { summary: orOriginal(tr.summary ?? "", c.summary) }) };
  });
}

/** Títulos de lecciones de varios cursos (calendario). */
export async function lessonTitles(supabase: SupabaseClient, lang: Lang, lessonIds: string[]) {
  if (!lessonIds.length) return new Map<string, string>();
  const { data } = await supabase
    .from("course_translation_items")
    .select("item_id, title:data->>title")
    .eq("kind", "lesson")
    .eq("lang", lang)
    .eq("reviewed", true)
    .in("item_id", lessonIds)
    .returns<{ item_id: string; title: string | null }[]>();
  return new Map((data ?? []).filter((r) => r.title?.trim()).map((r) => [r.item_id, r.title!]));
}

/** Idiomas publicados de un curso, además del original. */
export async function publishedLangs(supabase: SupabaseClient, course: { id: string; language: string | null }): Promise<Lang[]> {
  const { data } = await supabase.from("course_translations").select("lang").eq("course_id", course.id).eq("published", true);
  const found = new Set((data ?? []).map((r) => r.lang));
  return targetLangs(course.language).filter((l) => found.has(l));
}
