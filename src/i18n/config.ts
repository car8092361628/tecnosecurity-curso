/**
 * Idiomas de la plataforma. El español es el idioma en que están escritos los textos en el código.
 * Para agregar uno: súmalo aquí y en las listas de este archivo, crea src/i18n/packs/<código>.ts y
 * <código>.client.ts, y regístralos en src/i18n/server.ts y src/components/i18n-provider.tsx.
 * TypeScript avisa de lo que falte.
 */
export const LANGS = ["es", "en", "pt", "fr"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "es";

export const LANG_NAME: Record<Lang, string> = { es: "Español", en: "English", pt: "Português", fr: "Français" };

/** Código para fechas y precios. */
export const DATE_LOCALE: Record<Lang, string> = { es: "es", en: "en", pt: "pt-BR", fr: "fr" };

/** Código para las vistas previas de enlaces y, como base, para PayPal. */
export const LOCALE_TAG: Record<Lang, string> = { es: "es_ES", en: "en_US", pt: "pt_BR", fr: "fr_FR" };

/** Cookie con el idioma elegido a mano; manda sobre el país. */
export const LANG_COOKIE = "ts_idioma";

export const isLang = (v: unknown): v is Lang => (LANGS as readonly unknown[]).includes(v);

const SPANISH = "ES MX GT HN SV NI CR PA CU DO PR CO VE EC PE BO CL AR UY PY GQ".split(" ");
const PORTUGUESE = "BR PT AO MZ CV GW ST TL".split(" ");
const FRENCH = "FR BE LU MC HT SN CI CM ML BF NE TG BJ GA CG CD GN MG DJ KM TD CF MA DZ TN GF GP MQ RE YT NC PF PM BL MF WF".split(" ");

/** Idioma de un país (código ISO de dos letras). En los países que no están en las listas se usa inglés. */
export function langForCountry(country: string | null | undefined): Lang | null {
  const c = country?.trim().toUpperCase() ?? "";
  // XX: país desconocido.
  if (!/^[A-Z]{2}$/.test(c) || c === "XX") return null;
  if (SPANISH.includes(c)) return "es";
  if (PORTUGUESE.includes(c)) return "pt";
  if (FRENCH.includes(c)) return "fr";
  return "en";
}

/** Primer idioma disponible de la cabecera Accept-Language del navegador. */
export function langForBrowser(header: string | null | undefined): Lang | null {
  const wanted = (header ?? "")
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { lang: tag.slice(0, 2).toLowerCase(), q: q ? Number(q.slice(2)) || 0 : 1 };
    })
    .filter((w) => w.q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted.map((w) => w.lang).find(isLang) ?? null;
}

// "cu-bot": Cubot es una marca de celulares.
const BOT = /(?<!cu)bot|crawl|spider|slurp|facebookexternalhit|whatsapp|preview/i;

/**
 * Idioma de la visita: 1) el elegido a mano, 2) el del país, 3) el del navegador, 4) español.
 * Los buscadores ven siempre español: revisan desde Estados Unidos y los cursos están en español.
 */
export function pickLang(v: { cookie?: string | null; country?: string | null; accept?: string | null; userAgent?: string | null }): Lang {
  if (isLang(v.cookie)) return v.cookie;
  if (BOT.test(v.userAgent ?? "")) return DEFAULT_LANG;
  return langForCountry(v.country) ?? langForBrowser(v.accept) ?? DEFAULT_LANG;
}

// Países que acepta el botón de PayPal en español (un país fuera de la lista hace fallar su carga).
const PAYPAL_ES = "ES MX GT HN SV NI CR PA DO CO VE EC PE BO CL AR UY PY US".split(" ");

/**
 * Idioma y país para la ventana de pago de PayPal: el país que propone en el formulario de tarjeta sale de aquí.
 * En español sin país conocido se usa República Dominicana, donde está la cuenta que cobra.
 */
export function paypalLocale(lang: Lang, country: string | null | undefined): string {
  const c = country?.trim().toUpperCase() ?? "";
  if (lang === "es") return `es_${PAYPAL_ES.includes(c) ? c : "DO"}`;
  if (lang === "pt" && c === "PT") return "pt_PT";
  return LOCALE_TAG[lang];
}
