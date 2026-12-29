import { NextResponse } from "next/server";
import { isLang } from "@/i18n/config";
import { getCurrentUser } from "@/lib/auth";
import { BATCH_ITEMS, itemChars, itemKey, itemStatus, loadSourceItems, loadTranslationRows, sourceLang } from "@/lib/course-translations";
import { mfaState } from "@/lib/mfa";
import { isAiConfigured, translateItems, TranslationError } from "@/lib/translate-ai";

// Una lección larga puede tardar un par de minutos.
export const maxDuration = 300;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Traduce con IA unos pocos textos de un curso y los guarda como borrador por revisar. */
export async function POST(request: Request) {
  if (!isAiConfigured()) return fail("La traducción con IA no está configurada.", 503);
  const body = (await request.json().catch(() => ({}))) as { courseId?: unknown; lang?: unknown; items?: unknown };
  const { supabase, user, tenant } = await getCurrentUser();
  if (!user) return fail("Inicia sesión de nuevo.", 401);
  if ((await mfaState(supabase)).current !== "aal2") return fail("Escribe el código de tu app autenticadora y vuelve a intentar.", 403);
  const courseId = String(body.courseId ?? "");
  const [{ data: course }, { data: canEdit }] = await Promise.all([
    supabase.from("courses").select("id, language").eq("id", courseId).eq("tenant_id", tenant.id).maybeSingle(),
    supabase.rpc("can_edit_course", { p_course: courseId }),
  ]);
  if (!course || canEdit !== true) return fail("No puedes editar este curso.", 403);
  const from = sourceLang(course.language);
  const lang = body.lang;
  if (!isLang(lang) || lang === from) return fail("Idioma no válido.", 400);

  const wanted = new Set(Array.isArray(body.items) ? body.items.slice(0, BATCH_ITEMS).map(String) : []);
  const [sources, { rows, missingTables }] = await Promise.all([loadSourceItems(supabase, courseId), loadTranslationRows(supabase, courseId, lang)]);
  if (missingTables) return fail("Falta preparar la base de datos para los idiomas.", 503);
  // Nunca pisa un texto que alguien ya revisó, ni vuelve a pagar un borrador al día.
  const items = sources.filter((i) => {
    if (!wanted.has(itemKey(i.kind, i.id))) return false;
    const status = itemStatus(i, rows.get(itemKey(i.kind, i.id)));
    return status === "missing" || status === "outdated";
  });
  if (!items.length) return NextResponse.json({ saved: 0 });

  const { data: allowed } = await supabase.rpc("reserve_ai_translation", { p_course: courseId, p_lang: lang, p_chars: items.reduce((n, i) => n + itemChars(i), 0) });
  if (allowed !== true) return fail("Llegaste al límite diario de traducción con IA. Sigue mañana o traduce a mano.", 429);

  let translated;
  try {
    translated = await translateItems(items, from, lang);
  } catch (e) {
    if (e instanceof TranslationError) return fail(e.message, e.refused ? 422 : 502);
    throw e;
  }
  const { error: langError } = await supabase.from("course_translations").upsert({ course_id: courseId, lang }, { onConflict: "course_id,lang", ignoreDuplicates: true });
  const { error } = langError
    ? { error: langError }
    : await supabase.from("course_translation_items").upsert(
        items.map((i, n) => ({ course_id: courseId, lang, kind: i.kind, item_id: i.id, source: i.source, data: translated[n], reviewed: false })),
      );
  if (error) {
    console.error("[traducción con IA] guardar", error);
    return fail("No se pudo guardar la traducción.", 500);
  }
  return NextResponse.json({ saved: items.length });
}
