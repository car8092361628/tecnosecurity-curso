"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { DEFAULT_LANG, type Lang } from "@/i18n/config";
import { en, type ClientKey } from "@/i18n/packs/en.client";
import { fr } from "@/i18n/packs/fr.client";
import { pt } from "@/i18n/packs/pt.client";
import { translateWith, type Vars } from "@/i18n/translate";

const PACKS: Record<Lang, Record<ClientKey, string> | null> = { es: null, en, pt, fr };
const LangContext = createContext<Lang>(DEFAULT_LANG);

export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <LangContext value={lang}>{children}</LangContext>;
}

/** Idioma y traductor para componentes del navegador (textos en src/i18n/packs/*.client.ts). */
export function useT() {
  const lang = useContext(LangContext);
  return useMemo(() => ({ lang, t: (key: ClientKey, vars?: Vars) => translateWith(PACKS[lang], key, vars) }), [lang]);
}
