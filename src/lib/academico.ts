// Formación académica: títulos, certificaciones y experiencia (ver supabase/academico.sql).

export type AcademicKind = "degree" | "certification" | "experience";

export type AcademicRecord = {
  id: string;
  user_id: string;
  kind: AcademicKind;
  level: string;
  title: string;
  institution: string;
  country: string;
  year: number | null;
  expires_on: string | null;
  verify_url: string;
  start_date: string | null;
  end_date: string | null;
  description: string;
  document_path: string | null;
  document_name: string;
  verified: boolean;
  created_at: string;
};

export const ACADEMIC_FIELDS =
  "id, user_id, kind, level, title, institution, country, year, expires_on, verify_url, start_date, end_date, description, document_path, document_name, verified, created_at";

export const ACADEMIC_BUCKET = "academic-files";

export const KIND_TITLE: Record<AcademicKind, string> = {
  degree: "Títulos",
  certification: "Certificaciones",
  experience: "Experiencia",
};

export const LEVELS: [string, string][] = [
  ["tecnico", "Técnico"],
  ["licenciatura", "Licenciatura o ingeniería"],
  ["diplomado", "Diplomado"],
  ["especialidad", "Especialidad"],
  ["maestria", "Maestría"],
  ["doctorado", "Doctorado"],
  ["otro", "Otro"],
];
export const levelName = (v: string) => LEVELS.find(([k]) => k === v)?.[1] ?? "";

/** Días que faltan para que venza una certificación (negativo si ya venció). */
export function daysToExpire(expires: string | null) {
  if (!expires) return null;
  const end = new Date(`${expires}T23:59:59`);
  return Math.ceil((end.getTime() - Date.now()) / 86_400_000);
}

const fmtMonth = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("es", { month: "short", year: "numeric" }) : "");

/** Línea corta para mostrar un registro, por ejemplo "Licenciatura · UMSA · 2015". */
export function recordSummary(r: Pick<AcademicRecord, "kind" | "level" | "institution" | "year" | "start_date" | "end_date" | "expires_on">) {
  if (r.kind === "experience") {
    const range = `${fmtMonth(r.start_date)} – ${r.end_date ? fmtMonth(r.end_date) : "actual"}`;
    return [r.institution, r.start_date ? range : ""].filter(Boolean).join(" · ");
  }
  const parts = [r.kind === "degree" ? levelName(r.level) : "", r.institution, r.year ? String(r.year) : ""];
  if (r.kind === "certification" && r.expires_on) parts.push(`vence ${fmtMonth(r.expires_on)}`);
  return parts.filter(Boolean).join(" · ");
}
