/** Deja el número como lo pide wa.me: solo cifras con código de país. Vacío → "" y no válido → null. */
export function normalizeWhatsapp(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, "").replace(/^00/, "");
  // República Dominicana sin el 1 del país: 809, 829 y 849.
  if (/^8[024]9\d{7}$/.test(digits)) digits = `1${digits}`;
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
}

export function whatsappUrl(number: string, text: string) {
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
