// Textos tal como los tratan las funciones de Postgres: cuentan letras, no unidades de JavaScript, y trim() solo quita espacios.
export const trim = (text: string | null | undefined) => (text ?? "").replace(/^ +| +$/g, "");
export const left = (text: string, size: number) => [...text].slice(0, size).join("");
export const size = (text: string) => [...text].length;
/** Hasta el primer separador. */
export const before = (text: string, separator: string) => text.split(separator)[0];

const PLAIN: Readonly<Record<string, string>> = { á: "a", é: "e", í: "i", ó: "o", ú: "u", ü: "u", ñ: "n" };
/** Dirección web de un instructor: su nombre sin tildes y el principio de su identificador. */
export function instructorSlug(name: string, id: string): string {
  const plain = name.toLowerCase().replace(/[áéíóúüñ]/g, (c) => PLAIN[c]).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${(plain || "instructor").slice(0, 60)}-${id.replaceAll("-", "").slice(0, 4)}`;
}
export const validEmail = (email: string) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email);
