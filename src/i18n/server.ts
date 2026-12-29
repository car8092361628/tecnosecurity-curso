import { cache } from "react";
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { LANG_COOKIE, paypalLocale, pickLang, type Lang } from "@/i18n/config";
import { en, type MessageKey } from "@/i18n/packs/en";
import { fr } from "@/i18n/packs/fr";
import { pt } from "@/i18n/packs/pt";
import { translateWith, type Vars } from "@/i18n/translate";

const PACKS: Record<Lang, Record<MessageKey, string> | null> = { es: null, en, pt, fr };

/** Idioma de la visita actual. Vercel informa el país en x-vercel-ip-country (Cloudflare, en cf-ipcountry). */
export const getLang = cache(async (): Promise<Lang> => {
  const [c, h] = await Promise.all([cookies(), headers()]);
  return pickLang({
    cookie: c.get(LANG_COOKIE)?.value,
    country: h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country"),
    accept: h.get("accept-language"),
    userAgent: h.get("user-agent"),
  });
});

/** Idioma y país de la ventana de PayPal para la visita actual. */
export async function getPayPalLocale() {
  const [lang, h] = await Promise.all([getLang(), headers()]);
  return paypalLocale(lang, h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country"));
}

/** Para funciones que reciben el idioma como dato. */
export const translate = (lang: Lang, text: string, vars?: Vars) => translateWith(PACKS[lang], text, vars);

/**
 * `t` traduce textos fijos (TypeScript avisa si falta la traducción) y
 * `tr` los que llegan de la base de datos o de una lista; si no están traducidos quedan en español.
 */
export async function getT() {
  const lang = await getLang();
  return {
    lang,
    t: (key: MessageKey, vars?: Vars) => translate(lang, key, vars),
    tr: (text: string, vars?: Vars) => translate(lang, text, vars),
  };
}

/** generateMetadata con el título traducido. */
export const pageMetadata = (title: MessageKey, extra?: Metadata) => async (): Promise<Metadata> => ({ title: (await getT()).t(title), ...extra });
