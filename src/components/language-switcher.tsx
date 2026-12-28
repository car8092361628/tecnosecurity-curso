"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { LANG_COOKIE, LANG_NAME, LANGS } from "@/i18n/config";
import { useT } from "@/components/i18n-provider";

const YEAR = 60 * 60 * 24 * 365;

/** Cambia el idioma a mano. La elección se guarda un año en este navegador y manda sobre el país. */
export function LanguageSwitcher() {
  const { lang, t } = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <select
      aria-label={t("Idioma")}
      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm"
      value={lang}
      disabled={pending}
      onChange={(e) => {
        document.cookie = `${LANG_COOKIE}=${e.target.value}; path=/; max-age=${YEAR}; samesite=lax`;
        start(() => router.refresh());
      }}
    >
      {LANGS.map((l) => <option key={l} value={l} lang={l}>{LANG_NAME[l]}</option>)}
    </select>
  );
}
