"use server";

import { createHash, randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { createAdminClient, isAdminClientConfigured } from "@/lib/supabase/admin";
import { BUCKET, KIND_SLUG, kindFromSlug, normalizeId, type ApplicationKind, type FileKind } from "@/lib/registro";

const str = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const FILE_KINDS: FileKind[] = ["id_document", "registration", "selfie", "authorization_letter", "sample_lesson", "other"];

const page = (kind: ApplicationKind) => `/registro/${KIND_SLUG[kind]}`;
const fail = (kind: ApplicationKind, message: string): never => redirect(`${page(kind)}?error=${encodeURIComponent(message)}#datos`);

/** Guarda la solicitud abierta de la persona (la crea si aún no existe). */
export async function saveApplication(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20));
  if (!kind) redirect("/registro");
  const { supabase, user, tenant } = await requireUser(page(kind));

  const values = {
    country: str(formData, "country", 2).toUpperCase() || "BO",
    id_type: str(formData, "id_type", 10) || "NIT",
    id_number: normalizeId(str(formData, "id_number", 40)),
    contact_email: str(formData, "contact_email", 160).toLowerCase(),
    phone: str(formData, "phone", 30),
    terms_accepted: formData.get("terms_accepted") === "on",
    ...(kind === "company"
      ? {
          legal_name: str(formData, "legal_name", 160),
          trade_name: str(formData, "trade_name", 80),
          desired_slug: str(formData, "desired_slug", 40).toLowerCase().replace(/[^a-z0-9-]/g, ""),
          registration_number: str(formData, "registration_number", 40),
          legal_rep_name: str(formData, "legal_rep_name", 120),
          legal_rep_id: str(formData, "legal_rep_id", 30),
          billing_address: str(formData, "billing_address", 240),
        }
      : {
          display_name: str(formData, "display_name", 80),
          specialty: str(formData, "specialty", 120),
          bio: str(formData, "bio", 4000),
          paypal_email: str(formData, "paypal_email", 160).toLowerCase(),
          copyright_accepted: formData.get("copyright_accepted") === "on",
        }),
  };

  const id = str(formData, "id", 40);
  if (id) {
    const { error } = await supabase.from("applications").update(values).eq("id", id).eq("user_id", user.id);
    if (error) fail(kind, error.message.includes("ya fue enviada") ? "La solicitud ya fue enviada: espera la respuesta." : "No se pudo guardar. Revisa los datos.");
  } else {
    const { error } = await supabase
      .from("applications")
      .insert({ ...values, kind, user_id: user.id, tenant_id: kind === "instructor" && tenant.id ? tenant.id : null });
    if (error) fail(kind, error.code === "23505" ? "Ya tienes una solicitud abierta de este tipo." : "No se pudo guardar. Revisa los datos.");
  }
  revalidatePath(page(kind));
  redirect(`${page(kind)}?ok=guardado#documentos`);
}

/** Registra un documento ya subido al bucket privado. Se llama desde el navegador después de subirlo. */
export async function addApplicationFile(applicationId: string, kind: FileKind, path: string, name: string) {
  const { supabase } = await requireUser("/registro");
  if (!FILE_KINDS.includes(kind) || !path.startsWith(`${applicationId}/`)) return { error: "Archivo inválido." };
  const { error } = await supabase.from("application_files").insert({ application_id: applicationId, kind, path, name: name.slice(0, 200) });
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    return { error: "No se pudo guardar el documento." };
  }
  revalidatePath("/registro", "layout");
  return { error: null };
}

export async function removeApplicationFile(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20)) ?? "company";
  const { supabase } = await requireUser(page(kind));
  const id = str(formData, "file_id", 40);
  const { data } = await supabase.from("application_files").delete().eq("id", id).select("path").maybeSingle<{ path: string }>();
  if (data?.path) await supabase.storage.from(BUCKET).remove([data.path]);
  revalidatePath(page(kind));
  redirect(`${page(kind)}#documentos`);
}

export async function submitApplication(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20)) ?? "company";
  const { supabase } = await requireUser(page(kind));
  const { data, error } = await supabase.rpc("submit_application", { p_application: str(formData, "id", 40) });
  if (error) redirect(`${page(kind)}?error=${encodeURIComponent("No se pudo enviar. Intenta de nuevo.")}#enviar`);
  if (data !== "ok") redirect(`${page(kind)}?faltan=${encodeURIComponent(String(data))}#enviar`);
  revalidatePath("/", "layout");
  redirect(`${page(kind)}?ok=enviada`);
}

/** Borra un borrador para empezar de nuevo. */
export async function deleteDraft(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20)) ?? "company";
  const { supabase } = await requireUser(page(kind));
  const id = str(formData, "id", 40);
  const { data: files } = await supabase.from("application_files").select("path").eq("application_id", id);
  const { error } = await supabase.from("applications").delete().eq("id", id).eq("status", "draft");
  if (!error && files?.length) await supabase.storage.from(BUCKET).remove(files.map((f) => f.path));
  revalidatePath(page(kind));
  redirect(page(kind));
}

/** Genera un código de 6 dígitos, lo guarda (solo su hash) y lo envía al correo de contacto. */
export async function sendContactCode(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20)) ?? "company";
  const { user } = await requireUser(page(kind));
  const id = str(formData, "id", 40);
  const back = (q: string) => redirect(`${page(kind)}?${q}#verificar`);
  if (!isAdminClientConfigured() || !isEmailConfigured()) back(`error=${encodeURIComponent("El envío de códigos aún no está configurado.")}`);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const hash = createHash("sha256").update(`${code}:${id}`).digest("hex");
  const { data, error } = await createAdminClient().rpc("store_contact_code", { p_application: id, p_user: user.id, p_hash: hash });
  if (error) back(`error=${encodeURIComponent("No se pudo crear el código.")}`);
  const result = String(data ?? "");
  if (!result.startsWith("ok:")) back(`error=${encodeURIComponent(result)}`);
  const email = result.slice(3);
  const sent = await sendEmail(
    email,
    `Tu código de verificación: ${code}`,
    `Hola:\n\nTu código para verificar este correo en el registro es: ${code}\n\nVence en 15 minutos. Si no lo pediste, ignora este mensaje.`,
  );
  if (sent.error) back(`error=${encodeURIComponent(sent.error)}`);
  back(`ok=codigo`);
}

export async function verifyContactCode(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20)) ?? "company";
  const { supabase } = await requireUser(page(kind));
  const { data, error } = await supabase.rpc("verify_contact_code", { p_application: str(formData, "id", 40), p_code: str(formData, "code", 20) });
  if (error || data !== "ok") redirect(`${page(kind)}?error=${encodeURIComponent(error ? "No se pudo verificar." : String(data))}#verificar`);
  revalidatePath(page(kind));
  redirect(`${page(kind)}?ok=verificado#verificar`);
}

/** El dueño confirma una vez al año que sus datos siguen vigentes. */
export async function confirmRevalidation(formData: FormData) {
  const kind = kindFromSlug(str(formData, "tipo", 20)) ?? "company";
  const { supabase } = await requireUser(page(kind));
  const { data, error } = await supabase.rpc("confirm_revalidation", { p_application: str(formData, "id", 40) });
  if (error || data !== "ok") redirect(`${page(kind)}?error=${encodeURIComponent(error ? "No se pudo revalidar." : String(data))}`);
  revalidatePath(page(kind));
  redirect(`${page(kind)}?ok=revalidado`);
}
