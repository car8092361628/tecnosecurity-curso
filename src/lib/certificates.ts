import { randomInt } from "node:crypto";

// Sin letras ni números que se confundan (0/O, 1/I/L)
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateCertificateCode() {
  const part = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `TS-${part()}-${part()}`;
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

export function siteUrl() {
  // En Vercel se usa automáticamente el dominio de producción si no se definió NEXT_PUBLIC_SITE_URL.
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = process.env.NEXT_PUBLIC_SITE_URL || (vercel ? `https://${vercel}` : "http://localhost:3000");
  return url.replace(/\/$/, "");
}

export function verifyUrl(code: string) {
  return `${siteUrl()}/verificar/${encodeURIComponent(code)}`;
}

export function formatDate(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("es", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}
