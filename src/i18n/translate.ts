export type Vars = Record<string, string | number>;

/** Traduce `text` y completa los {datos}. Sin traducción, deja el texto en español. */
export function translateWith(pack: Readonly<Record<string, string>> | null, text: string, vars?: Vars) {
  const out = pack && Object.hasOwn(pack, text) ? pack[text] : text;
  return vars ? out.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : out;
}
