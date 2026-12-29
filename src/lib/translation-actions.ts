"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isLang, type Lang } from "@/i18n/config";
import { parseArea, requireCourseEditor } from "@/lib/auth";
import { asList, isItemKind, ITEM_FIELDS, itemKey, sourceLang, type ItemData, type ItemKind } from "@/lib/course-translations";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function editor(formData: FormData) {
  const ctx = await requireCourseEditor(str(formData, "course_id"), parseArea(formData.get("area")));
  const { data } = await ctx.supabase.from("courses").select("language").eq("id", ctx.course.id).maybeSingle();
  const lang = str(formData, "lang");
  if (!isLang(lang) || lang === sourceLang(data?.language)) redirect(`${ctx.base}/idiomas`);
  const back = (qs = "", hash = "") => `${ctx.base}/idiomas?lang=${lang}${qs}${hash}`;
  return { ...ctx, lang: lang as Lang, back };
}

/** Guarda un bloque de la pantalla de idiomas y lo marca como revisado. Un texto vacío queda sin traducir. */
export async function saveTranslation(formData: FormData) {
  const { supabase, course, lang, back } = await editor(formData);
  const hash = `#${str(formData, "block")}`;
  const save: { course_id: string; lang: Lang; kind: ItemKind; item_id: string; source: ItemData; data: ItemData; reviewed: boolean }[] = [];
  const clear: { kind: ItemKind; id: string }[] = [];
  for (const raw of formData.getAll("item")) {
    // El original que se veía en pantalla: si cambió mientras tanto, la traducción quedará como desactualizada.
    let item: { kind?: unknown; id?: unknown; source?: ItemData };
    try {
      item = JSON.parse(String(raw));
    } catch {
      continue;
    }
    if (!isItemKind(item.kind) || typeof item.id !== "string" || !item.source) continue;
    const key = itemKey(item.kind, item.id);
    const data: ItemData = {};
    for (const field of ITEM_FIELDS[item.kind]) {
      const values = formData.getAll(`${key}:${field}`).map((v) => String(v).replace(/\r\n/g, "\n").trim().slice(0, 30000));
      data[field] = Array.isArray(item.source[field]) ? values : (values[0] ?? "");
    }
    if (Object.values(data).flatMap(asList).some(Boolean)) save.push({ course_id: course.id, lang, kind: item.kind, item_id: item.id, source: item.source, data, reviewed: true });
    else clear.push({ kind: item.kind, id: item.id });
  }

  const results = await Promise.all(
    clear.map((c) => supabase.from("course_translation_items").delete().eq("course_id", course.id).eq("lang", lang).eq("kind", c.kind).eq("item_id", c.id)),
  );
  if (save.length) {
    results.push(await supabase.from("course_translations").upsert({ course_id: course.id, lang }, { onConflict: "course_id,lang", ignoreDuplicates: true }));
    results.push(await supabase.from("course_translation_items").upsert(save));
  }
  if (results.some((r) => r.error)) redirect(back(`&error=${encodeURIComponent("No se pudo guardar la traducción. Recarga la página e intenta de nuevo.")}`, hash));
  revalidatePath("/", "layout");
  redirect(back("&ok=1", hash));
}

/** Publica un idioma o lo retira. Al retirarlo no se borra nada. */
export async function publishTranslation(formData: FormData) {
  const { supabase, course, lang, back } = await editor(formData);
  const published = str(formData, "published") === "1";
  if (published) {
    const { data } = await supabase
      .from("course_translation_items")
      .select("reviewed")
      .eq("course_id", course.id)
      .eq("lang", lang)
      .eq("kind", "course")
      .maybeSingle();
    if (!data?.reviewed) redirect(back(`&error=${encodeURIComponent("Antes de publicar, revisa y guarda la ficha del curso.")}`));
  }
  const { error } = await supabase.from("course_translations").upsert({ course_id: course.id, lang, published }, { onConflict: "course_id,lang" });
  if (error) redirect(back(`&error=${encodeURIComponent("No se pudo cambiar la publicación.")}`));
  revalidatePath("/", "layout");
  redirect(back(published ? "&ok=publicado" : "&ok=retirado"));
}
