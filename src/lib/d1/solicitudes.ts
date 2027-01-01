// Solicitudes de registro de empresas e instructores: qué les falta, envío, revisión y revalidación.
// Equivale a registro.sql, academico.sql y validaciones.sql.
import { SERVER, deleteBatch, insertBatch, updateBatch, type Row } from "./escritura.ts";
import { superAdmin } from "./permisos.ts";
import { instructorSlug, left, size, trim, validEmail } from "./textos.ts";
import type { Transaction } from "./transaccion.ts";

const COLUMNS = [
  "id", "user_id", "kind", "status", "country", "id_type", "id_number", "legal_name", "trade_name", "desired_slug", "legal_rep_name", "legal_rep_id",
  "billing_address", "display_name", "specialty", "bio", "paypal_email", "contact_email", "phone", "terms_accepted", "copyright_accepted",
  "check_identity", "check_documents", "tenant_id", "email_verified_at", "revalidate_by",
] as const;
type Application = Record<Exclude<(typeof COLUMNS)[number], `${string}_accepted` | `check_${string}` | "tenant_id" | "email_verified_at" | "revalidate_by">, string> & {
  terms_accepted: number; copyright_accepted: number; check_identity: number; check_documents: number;
  tenant_id: string | null; email_verified_at: string | null; revalidate_by: string | null;
};

const DAY = 86_400_000;
const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
export const now = () => new Date().toISOString();
export const byId = (id: string) => (row: string, bind: (value: unknown) => string) => `${row}.id = ${bind(id)}`;

/** La solicitud, si cumple la condición (sus valores son ?4, ?5...). */
async function find(tx: Transaction, id: string, condition = "1", ...values: string[]): Promise<Application | undefined> {
  const [application] = await tx.read<Application>(COLUMNS, `applications WHERE id = ?3 AND ${condition}`, id, ...values);
  return application;
}

// --- Qué le falta ------------------------------------------------------------------------------------

const RESERVED = ["www", "admin", "api", "app", "mail", "soporte", "ayuda", "blog", "cursos", "static", "cdn"];
const FREE_EMAIL = [
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.es", "outlook.com", "outlook.es", "live.com", "msn.com", "yahoo.com", "yahoo.es", "ymail.com",
  "icloud.com", "me.com", "aol.com", "gmx.com", "proton.me", "protonmail.com", "zoho.com", "mail.com", "yandex.com",
];
/** En orden: se usa la primera que corresponde al tipo y al país. Un RNC solo vale en República Dominicana. */
const ID_FORMATS: readonly { type: string; country?: string; format: RegExp; only?: true }[] = [
  { type: "RNC", country: "DO", format: /^[0-9]{9}$/, only: true },
  { type: "CI", country: "DO", format: /^[0-9]{11}$/ },
  { type: "NIT", country: "BO", format: /^[0-9]{7,12}$/ },
  { type: "CI", country: "BO", format: /^[0-9]{5,10}[A-Z0-9]{0,4}$/ },
  { type: "RUC", country: "PE", format: /^(10|15|17|20)[0-9]{9}$/ },
  { type: "RUC", country: "EC", format: /^[0-9]{13}$/ },
  { type: "RUC", country: "PY", format: /^[0-9]{6,9}$/ },
  { type: "RUT", country: "CL", format: /^[0-9]{7,8}[0-9K]$/ },
  { type: "RUT", country: "UY", format: /^[0-9]{12}$/ },
  { type: "CUIT", format: /^(20|23|24|27|30|33|34)[0-9]{9}$/ },
  { type: "RFC", format: /^[A-Z]{3,4}[0-9]{6}[A-Z0-9]{3}$/ },
  { type: "NIF", format: /^([0-9]{8}[A-Z]|[XYZ][0-9]{7}[A-Z]|[A-HJNPQRSUVW][0-9]{7}[0-9A-J])$/ },
  { type: "NIT", country: "CO", format: /^[0-9]{8,10}$/ },
  { type: "CI", format: /^[0-9]{5,12}[A-Z0-9]{0,3}$/ },
];
export function validId(country: string, type: string, number: string): boolean {
  if (!/^[A-Z0-9]{4,20}$/.test(number)) return false;
  const rule = ID_FORMATS.find((r) => r.type === type && (r.only || !r.country || r.country === country));
  return !rule || ((!rule.country || rule.country === country) && rule.format.test(number));
}

const SETTING = `(SELECT value = 'true' FROM platform_settings WHERE key = 'verify_contact_email')`;

async function problemsOf(tx: Transaction, a: Application): Promise<string[]> {
  const files = (await tx.read<{ kind: string }>(["kind"], "application_files WHERE application_id = ?3 GROUP BY kind ORDER BY kind", a.id)).map((f) => f.kind);
  const company = a.kind === "company";
  const problems: string[] = [];
  const require = (ok: unknown, message: string) => void (ok || problems.push(message));

  if (a.id_number === "") problems.push("Escribe el número de identificación.");
  else if (!validId(a.country, a.id_type, a.id_number)) {
    problems.push(`El número ${a.id_number} no tiene un formato válido de ${a.id_type} para el país elegido.`);
  } else if (
    await tx.holds(
      `EXISTS (SELECT 1 FROM applications WHERE id <> ?3 AND kind = ?4 AND country = ?5 AND id_type = ?6 AND id_number = ?7 AND status NOT IN ('draft', 'rejected'))`,
      a.id, a.kind, a.country, a.id_type, a.id_number,
    )
  ) {
    problems.push(`${company ? "Ya hay una empresa registrada" : "Ya hay un instructor registrado"} con esa identificación. Si es tuya, escríbenos.`);
  }
  require(validEmail(a.contact_email), "Escribe un correo de contacto válido.");
  require(a.phone.replace(/[^0-9]/g, "").length >= 7, "Escribe un teléfono de contacto.");
  require(files.includes("id_document"), "Adjunta el documento de identificación.");
  require(files.includes("selfie"), "Adjunta una foto sosteniendo la cédula.");
  if (company) {
    require(size(a.legal_name) >= 3, "Escribe la razón social.");
    require(size(a.trade_name) >= 2, "Escribe el nombre comercial.");
    require(size(a.legal_rep_name) >= 5, "Escribe el nombre del representante legal.");
    require(a.legal_rep_id.replace(/[^A-Za-z0-9]/g, "").length >= 5, "Escribe la cédula del representante legal.");
    require(size(a.billing_address) >= 8, "Escribe la dirección fiscal para la facturación.");
    const slugOk = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(a.desired_slug) && !RESERVED.includes(a.desired_slug);
    require(
      slugOk && !(await tx.holds(
        `EXISTS (SELECT 1 FROM tenants WHERE slug = ?3) OR EXISTS (SELECT 1 FROM applications
          WHERE kind = 'company' AND desired_slug = ?3 AND status NOT IN ('draft', 'rejected') AND id <> ?4)`,
        a.desired_slug, a.id,
      )),
      "Elige otra dirección corta: esa no está disponible o no es válida (letras, números y guiones, de 3 a 40).",
    );
    require(files.includes("registration"), "Adjunta la matrícula de comercio o el registro de la empresa.");
    require(
      !FREE_EMAIL.includes((a.contact_email.split("@")[1] ?? "").toLowerCase()) || files.includes("authorization_letter"),
      "Usas un correo gratuito: adjunta una carta de autorización firmada por el representante legal, o usa un correo con el dominio de la empresa.",
    );
  } else {
    require(size(a.display_name) >= 5, "Escribe tu nombre completo.");
    require(size(a.specialty) >= 3, "Escribe tu especialidad.");
    require(size(a.bio) >= 50, "Cuéntanos sobre ti (al menos 50 caracteres).");
    require(validEmail(a.paypal_email), "Escribe el correo de tu cuenta PayPal para cobrar tus ventas.");
    require(files.includes("sample_lesson"), "Adjunta una lección de muestra (video de hasta 2 minutos).");
    require(a.copyright_accepted, "Acepta la declaración de derechos de autor.");
  }
  require(a.terms_accepted, "Acepta los términos y condiciones.");
  require(
    company || (await tx.holds("EXISTS (SELECT 1 FROM academic_records WHERE user_id = ?3)", a.user_id)),
    "Agrega al menos un registro de formación académica (título, certificación o experiencia).",
  );
  require(a.email_verified_at || !(await tx.holds(SETTING)), "Verifica tu correo de contacto con el código que te enviamos.");
  return problems;
}

export async function applicationProblems(tx: Transaction, { p_application }: { p_application: string }): Promise<string[]> {
  const application = await find(tx, p_application, `(user_id = ?1 OR ${superAdmin})`);
  return application ? problemsOf(tx, application) : ["La solicitud no existe."];
}

// --- Quien la presenta -------------------------------------------------------------------------------

export async function submitApplication(tx: Transaction, { p_application }: { p_application: string }): Promise<string> {
  const application = await find(tx, p_application, "user_id = ?1 AND status IN ('draft', 'needs_changes')");
  if (!application) return "Esta solicitud no se puede enviar.";
  const problems = await problemsOf(tx, application);
  if (problems.length) return problems.join("\n");
  tx.write(
    updateBatch("applications", { status: "submitted", submitted_at: now(), decision_note: "" }, byId(application.id), tx.writer, {
      submittingApplication: application.id,
    }),
  );
  return "ok";
}

export async function confirmRevalidation(tx: Transaction, { p_application }: { p_application: string }): Promise<string> {
  const application = await find(tx, p_application, "user_id = ?1 AND status = 'approved'");
  if (!application) return "Esta solicitud no se puede revalidar.";
  if (application.revalidate_by && application.revalidate_by > dateIn(30)) {
    return "Todavía no hace falta: podrás revalidar desde 30 días antes del vencimiento.";
  }
  // La fecha la pone el servidor: la persona no puede cambiarla por su cuenta.
  tx.write(updateBatch("applications", { last_revalidated_at: now(), revalidate_by: dateIn(365) }, byId(application.id), SERVER));
  tx.write(insertBatch("application_events", [{ application_id: application.id, actor: tx.userId, action: "revalidated" }], tx.writer));
  return "ok";
}

const MINUTE = 60_000;
/** Guarda el código enviado al correo de contacto. Devuelve `ok:correo` o el motivo por el que no se puede. */
export async function storeContactCode(tx: Transaction, { p_application, p_user, p_hash }: { p_application: string; p_user: string; p_hash: string }): Promise<string> {
  const application = await find(tx, p_application, "user_id = ?4", p_user);
  if (!application) return "La solicitud no existe.";
  if (!["draft", "needs_changes", "submitted", "in_review"].includes(application.status)) return "Esta solicitud ya no admite códigos.";
  if (!validEmail(application.contact_email)) return "Guarda primero un correo de contacto válido.";
  const [previous] = await tx.read<{ sent_at: string; sent_count: number }>(["sent_at", "sent_count"], "contact_codes WHERE application_id = ?3", application.id);
  const age = previous ? Date.now() - Date.parse(previous.sent_at) : Infinity;
  if (age < MINUTE) return "Espera un minuto antes de pedir otro código.";
  if (age < DAY && previous.sent_count >= 5) return "Pediste demasiados códigos hoy. Intenta mañana.";
  const email = application.contact_email.toLowerCase();
  const code: Row = {
    application_id: application.id, email, code_hash: p_hash, expires_at: new Date(Date.now() + 15 * MINUTE), attempts: 0,
    sent_count: age < DAY ? previous.sent_count + 1 : 1, sent_at: now(),
  };
  tx.write(insertBatch("contact_codes", [code], tx.writer, { columns: ["application_id"] }));
  return `ok:${email}`;
}

const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const contactCodeHash = (code: string, application: string) => sha256(`${code.replace(/[^0-9]/g, "")}:${application}`);

export async function verifyContactCode(tx: Transaction, { p_application, p_code }: { p_application: string; p_code: string }): Promise<string> {
  const application = await find(tx, p_application, "user_id = ?1");
  if (!application) return "La solicitud no existe.";
  const [code] = await tx.read<{ email: string; code_hash: string; expires_at: string; attempts: number }>(
    ["email", "code_hash", "expires_at", "attempts"], "contact_codes WHERE application_id = ?3", application.id,
  );
  if (!code) return "Pide primero un código.";
  if (Date.parse(code.expires_at) < Date.now()) return "El código venció. Pide uno nuevo.";
  if (code.attempts >= 5) return "Demasiados intentos. Pide un código nuevo.";
  if (code.email !== application.contact_email.toLowerCase()) return "Cambiaste el correo: pide un código nuevo.";
  const ofApplication = (row: string, bind: (value: unknown) => string) => `${row}.application_id = ${bind(application.id)}`;
  if (code.code_hash !== (await contactCodeHash(p_code ?? "", application.id))) {
    tx.write(updateBatch("contact_codes", { attempts: code.attempts + 1 }, ofApplication, tx.writer));
    return "El código no es correcto.";
  }
  tx.write(updateBatch("applications", { email_verified_at: now() }, byId(application.id), SERVER));
  tx.write(deleteBatch("contact_codes", ofApplication, tx.writer));
  return "ok";
}

// --- Quien la revisa ---------------------------------------------------------------------------------

/** Suspende o reactiva la empresa o el instructor de una solicitud aprobada. */
function setActive(tx: Transaction, a: Application, active: boolean, note: string): void {
  if (a.kind === "company") {
    tx.write(updateBatch("tenants", { active }, (row, bind) => `${row}.id = ${bind(a.tenant_id)}`, tx.writer));
    return;
  }
  tx.write(
    updateBatch(
      "instructors", { status: active ? "approved" : "rejected", review_note: active ? "" : left(note, 1000) },
      (row, bind) => `${row}.user_id = ${bind(a.user_id)} AND ${row}.tenant_id = ${bind(a.tenant_id)}`, tx.writer,
    ),
  );
}

/** Crea la empresa, o el perfil del instructor en la suya. Devuelve la empresa, o nada si la solicitud no la indica. */
async function enroll(tx: Transaction, a: Application): Promise<string | null> {
  if (a.kind === "company") {
    const id = crypto.randomUUID();
    tx.write(insertBatch("tenants", [{ id, name: a.trade_name, slug: a.desired_slug, hero_title: `Cursos de ${a.trade_name}` }], tx.writer));
    tx.write(insertBatch("memberships", [{ user_id: a.user_id, tenant_id: id, role: "admin" }], tx.writer));
    return id;
  }
  if (!a.tenant_id) return null;
  tx.write(insertBatch("memberships", [{ user_id: a.user_id, tenant_id: a.tenant_id }], tx.writer, "ignore"));
  await approveInstructor(tx, a.user_id, a.tenant_id, instructorSlug(a.display_name, a.id), {
    display_name: left(a.display_name, 80), specialty: a.specialty, bio: a.bio,
  });
  return a.tenant_id;
}

/** Da de alta un instructor ya aprobado. Si tenía perfil, lo aprueba y solo cambia lo que trae `profile`. */
export async function approveInstructor(tx: Transaction, user: string, tenant: string, slug: string, profile: Row, initial: Row = {}): Promise<void> {
  const approved = { ...profile, status: "approved", review_note: "" };
  const exists = await tx.holds("EXISTS (SELECT 1 FROM instructors WHERE user_id = ?3 AND tenant_id = ?4)", user, tenant);
  tx.write(
    exists
      ? updateBatch("instructors", approved, (row, bind) => `${row}.user_id = ${bind(user)} AND ${row}.tenant_id = ${bind(tenant)}`, tx.writer)
      : insertBatch("instructors", [{ user_id: user, tenant_id: tenant, slug, ...initial, ...approved }], tx.writer),
  );
}

type Review = { p_application: string; p_action: string; p_note?: string | null };
export async function reviewApplication(tx: Transaction, { p_application, p_action, p_note }: Review): Promise<string> {
  if (!(await tx.holds(superAdmin))) tx.fail("Sin permiso");
  const a = await find(tx, p_application);
  if (!a) return "La solicitud no existe.";
  const note = left(trim(p_note), 1000);
  const decide = (values: Row) => {
    tx.write(updateBatch("applications", { ...values, reviewed_by: tx.userId, reviewed_at: now() }, byId(a.id), tx.writer));
    return "ok";
  };
  const is = (...statuses: string[]) => statuses.includes(a.status);
  if (["reject", "request_changes", "suspend"].includes(p_action) && size(note) < 5) return "Escribe el motivo: el solicitante lo verá en su cuenta.";

  switch (p_action) {
    case "start_review":
      return is("submitted") ? decide({ status: "in_review" }) : "Solo se puede revisar una solicitud enviada.";
    case "request_changes":
      return is("submitted", "in_review") ? decide({ status: "needs_changes", decision_note: note }) : "Esta solicitud no está en revisión.";
    case "reject":
      return is("submitted", "in_review", "needs_changes") ? decide({ status: "rejected", decision_note: note }) : "Esta solicitud no se puede rechazar.";
    case "approve": {
      if (!is("submitted", "in_review")) return "Solo se puede aprobar una solicitud enviada o en revisión.";
      const problems = await problemsOf(tx, a);
      if (problems.length) return `Le faltan datos: ${problems.join(" ")}`;
      if (!(a.check_identity && a.check_documents)) return "Marca primero en la lista de control que revisaste la identificación y los documentos.";
      const tenant_id = await enroll(tx, a);
      return tenant_id ? decide({ status: "approved", tenant_id, decision_note: note }) : "La solicitud no indica en qué sitio enseñará.";
    }
    case "suspend":
      if (!is("approved")) return "Solo se puede suspender una solicitud aprobada.";
      setActive(tx, a, false, `Suspendido: ${note}`);
      return decide({ status: "suspended", decision_note: note });
    case "reactivate":
      if (!is("suspended")) return "Solo se puede reactivar una solicitud suspendida.";
      setActive(tx, a, true, "");
      return decide({ status: "approved", decision_note: "" });
    default:
      return "Acción desconocida.";
  }
}

/** Tarea diaria: suspende a quien no revalidó sus datos 30 días después del plazo. Devuelve cuántos. */
export async function enforceRevalidation(tx: Transaction): Promise<number> {
  if (tx.userId && !(await tx.holds(superAdmin))) tx.fail("Sin permiso");
  const late = await tx.read<Application>(COLUMNS, "applications WHERE status = 'approved' AND revalidate_by < ?3 ORDER BY id", dateIn(-30));
  for (const a of late) {
    setActive(tx, a, false, "Suspendido: no revalidó sus datos a tiempo.");
    tx.write(updateBatch("applications", { status: "suspended", decision_note: "No se revalidaron los datos a tiempo." }, byId(a.id), tx.writer));
  }
  return late.length;
}
