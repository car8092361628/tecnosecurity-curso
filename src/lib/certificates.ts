import { DATE_LOCALE, type Lang } from "@/i18n/config";
import { randomInt } from "node:crypto";

// Sin letras ni números que se confundan (0/O, 1/I/L)
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateCertificateCode(prefix = "TS") {
  const part = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${prefix}-${part()}-${part()}`;
}

export function normalizeCode(code: string) {
  return code.trim().toUpperCase();
}

export function normalizeName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export type CertificateStatus = "vigente" | "vencido" | "revocado";

export function certificateStatus(cert: {
  revoked: boolean;
  expires_at: string;
}): CertificateStatus {
  if (cert.revoked) return "revocado";
  const today = new Date().toISOString().slice(0, 10);
  return cert.expires_at < today ? "vencido" : "vigente";
}

export const MODALITY_LABEL: Record<string, string> = {
  teorico: "Teórico",
  "teorico-practico": "Teórico-práctico",
};

/** Enlace de verificación en el sitio de la empresa que emitió el certificado. */
export function verifyUrl(origin: string, code: string) {
  return `${origin}/verificar/${encodeURIComponent(code)}`;
}

export function formatDate(date: string, lang: Lang = "es") {
  return new Date(`${date}T00:00:00`).toLocaleDateString(DATE_LOCALE[lang], {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
