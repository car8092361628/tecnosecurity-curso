// Datos y reglas compartidas del registro de empresas e instructores independientes.
// Las reglas definitivas viven en supabase/registro.sql; aquí solo se repiten para avisar antes de enviar.

export type ApplicationKind = "company" | "instructor";
export type ApplicationStatus = "draft" | "submitted" | "in_review" | "approved" | "rejected" | "needs_changes" | "suspended";
export type FileKind = "id_document" | "registration" | "selfie" | "authorization_letter" | "sample_lesson" | "other";

export type Application = {
  id: string;
  user_id: string;
  kind: ApplicationKind;
  status: ApplicationStatus;
  country: string;
  id_type: string;
  id_number: string;
  legal_name: string;
  trade_name: string;
  desired_slug: string;
  registration_number: string;
  legal_rep_name: string;
  legal_rep_id: string;
  billing_address: string;
  display_name: string;
  specialty: string;
  bio: string;
  paypal_email: string;
  contact_email: string;
  phone: string;
  terms_accepted: boolean;
  copyright_accepted: boolean;
  check_identity: boolean;
  check_documents: boolean;
  check_academic: boolean;
  decision_note: string;
  tenant_id: string | null;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
};

export type ApplicationFile = { id: string; kind: FileKind; path: string; name: string; created_at: string };
export type ApplicationEvent = { id: number; action: string; note: string; created_at: string; actor: string | null };

export const APPLICATION_FIELDS =
  "id, user_id, kind, status, country, id_type, id_number, legal_name, trade_name, desired_slug, registration_number, legal_rep_name, legal_rep_id, billing_address, display_name, specialty, bio, paypal_email, contact_email, phone, terms_accepted, copyright_accepted, check_identity, check_documents, check_academic, decision_note, tenant_id, created_at, updated_at, submitted_at, reviewed_at";

/** Dirección de la página según el tipo, y al revés. */
export const KIND_SLUG: Record<ApplicationKind, "empresa" | "instructor"> = { company: "empresa", instructor: "instructor" };
export const kindFromSlug = (s: string): ApplicationKind | null => (s === "empresa" ? "company" : s === "instructor" ? "instructor" : null);
export const KIND_LABEL: Record<ApplicationKind, string> = { company: "Empresa", instructor: "Instructor independiente" };

export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  draft: "Borrador",
  submitted: "Enviada",
  in_review: "En revisión",
  approved: "Aprobada",
  rejected: "Rechazada",
  needs_changes: "Requiere corrección",
  suspended: "Suspendida",
};

export const STATUS_CLASS: Record<ApplicationStatus, string> = {
  draft: "bg-slate-100 text-slate-700",
  submitted: "bg-amber-100 text-amber-900",
  in_review: "bg-sky-100 text-sky-900",
  approved: "bg-brand-50 text-brand-700",
  rejected: "bg-red-100 text-red-800",
  needs_changes: "bg-orange-100 text-orange-900",
  suspended: "bg-slate-800 text-white",
};

export const EVENT_LABEL: Record<string, string> = { created: "Creada", revalidated: "Datos revalidados", ...STATUS_LABEL };

export const COUNTRIES: [string, string][] = [
  ["DO", "República Dominicana"],
  ["BO", "Bolivia"],
  ["AR", "Argentina"],
  ["CL", "Chile"],
  ["CO", "Colombia"],
  ["CR", "Costa Rica"],
  ["CU", "Cuba"],
  ["EC", "Ecuador"],
  ["SV", "El Salvador"],
  ["ES", "España"],
  ["GT", "Guatemala"],
  ["HN", "Honduras"],
  ["MX", "México"],
  ["NI", "Nicaragua"],
  ["PA", "Panamá"],
  ["PY", "Paraguay"],
  ["PE", "Perú"],
  ["PR", "Puerto Rico"],
  ["UY", "Uruguay"],
  ["VE", "Venezuela"],
  ["US", "Estados Unidos"],
  ["ZZ", "Otro país"],
];
export const countryName = (code: string) => COUNTRIES.find(([c]) => c === code)?.[1] ?? code;

export const ID_TYPES: [string, string][] = [
  ["RNC", "RNC (República Dominicana)"],
  ["NIT", "NIT (número de identificación tributaria)"],
  ["CI", "Cédula de identidad (o de identidad y electoral)"],
  ["RUC", "RUC"],
  ["RUT", "RUT"],
  ["CUIT", "CUIT / CUIL"],
  ["RFC", "RFC"],
  ["NIF", "NIF / NIE / CIF"],
  ["OTRO", "Otro documento"],
];

export const FILE_LABEL: Record<FileKind, string> = {
  id_document: "Documento de identificación (RNC, NIT o cédula)",
  registration: "Registro mercantil o matrícula de comercio de la empresa",
  selfie: "Foto sosteniendo la cédula",
  authorization_letter: "Carta de autorización del representante legal",
  sample_lesson: "Lección de muestra (video de hasta 2 minutos)",
  other: "Otro documento",
};

export const FILE_HINT: Record<FileKind, string> = {
  id_document: "PDF o imagen, máximo 5 MB.",
  registration: "PDF o imagen de Fundempresa o el registro de tu país, máximo 5 MB.",
  selfie: "Foto de tu cara con la cédula al lado, que se lean los datos. Máximo 5 MB.",
  authorization_letter: "Obligatoria si usas un correo gratuito (Gmail, Hotmail…). Firmada por el representante legal. Máximo 5 MB.",
  sample_lesson: "Video MP4 o WebM de hasta 2 minutos enseñando un tema de tu especialidad. Máximo 50 MB.",
  other: "PDF o imagen, máximo 5 MB.",
};

export const FILES_BY_KIND: Record<ApplicationKind, FileKind[]> = {
  company: ["id_document", "registration", "selfie", "authorization_letter", "other"],
  instructor: ["id_document", "selfie", "sample_lesson", "other"],
};

export const FREE_EMAIL_DOMAINS = [
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.es", "outlook.com", "outlook.es", "live.com", "msn.com",
  "yahoo.com", "yahoo.es", "ymail.com", "icloud.com", "me.com", "aol.com", "gmx.com", "proton.me", "protonmail.com",
  "zoho.com", "mail.com", "yandex.com",
];
export const isFreeEmail = (email: string) => FREE_EMAIL_DOMAINS.includes(email.split("@")[1]?.toLowerCase() ?? "");

export const normalizeId = (v: string) => v.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 20);

/** El solicitante puede cambiar los datos en estos estados. */
export const isEditable = (s: ApplicationStatus) => s === "draft" || s === "needs_changes";

export const BUCKET = "application-files";
