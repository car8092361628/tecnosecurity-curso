"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ACADEMIC_BUCKET, type AcademicKind } from "@/lib/academico";

const str = (f: FormData, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const date = (f: FormData, k: string) => (/^\d{4}-\d{2}(-\d{2})?$/.test(str(f, k, 10)) ? (str(f, k, 10).length === 7 ? `${str(f, k, 10)}-01` : str(f, k, 10)) : null);
const KINDS: AcademicKind[] = ["degree", "certification", "experience"];
const PAGE = "/mi-cuenta/formacion";

/** Vuelve a la página desde la que se llegó (por ejemplo, la solicitud de instructor). */
const back = (f: FormData) => {
  const v = str(f, "volver", 100);
  return v.startsWith("/registro/") ? `${PAGE}?volver=${encodeURIComponent(v)}` : PAGE;
};
const withMsg = (url: string, k: string, v: string) => `${url}${url.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(v)}`;

export async function addAcademicRecord(formData: FormData) {
  const { supabase, user } = await requireUser(PAGE);
  const kind = str(formData, "kind", 20) as AcademicKind;
  if (!KINDS.includes(kind)) redirect(back(formData));
  const year = Number(str(formData, "year", 4));
  const values = {
    user_id: user.id,
    kind,
    level: kind === "degree" ? str(formData, "level", 20) : "",
    title: str(formData, "title", 160),
    institution: str(formData, "institution", 160),
    country: str(formData, "country", 2).toUpperCase().replace(/[^A-Z]/g, ""),
    year: kind !== "experience" && Number.isInteger(year) && year >= 1950 && year <= 2100 ? year : null,
    expires_on: kind === "certification" ? date(formData, "expires_on") : null,
    verify_url: kind === "certification" ? str(formData, "verify_url", 300) : "",
    start_date: kind === "experience" ? date(formData, "start_date") : null,
    end_date: kind === "experience" ? date(formData, "end_date") : null,
    description: kind === "experience" ? str(formData, "description", 600) : "",
  };
  if (values.title.length < 2 || values.institution.length < 2) redirect(withMsg(back(formData), "error", "Completa el nombre y la institución."));
  if (values.verify_url && !/^https?:\/\//.test(values.verify_url) && values.verify_url.length > 80) redirect(withMsg(back(formData), "error", "El enlace de verificación debe empezar con https://"));
  const { error } = await supabase.from("academic_records").insert(values);
  if (error) redirect(withMsg(back(formData), "error", "No se pudo guardar. Revisa las fechas y los datos."));
  revalidatePath(PAGE);
  redirect(withMsg(back(formData), "ok", "agregado"));
}

export async function deleteAcademicRecord(formData: FormData) {
  const { supabase } = await requireUser(PAGE);
  const { data } = await supabase.from("academic_records").delete().eq("id", str(formData, "id", 40)).select("document_path").maybeSingle<{ document_path: string | null }>();
  if (data?.document_path) await supabase.storage.from(ACADEMIC_BUCKET).remove([data.document_path]);
  revalidatePath(PAGE);
  redirect(back(formData));
}

/** Guarda el documento ya subido al bucket privado. Se llama desde el navegador. */
export async function attachAcademicDocument(recordId: string, path: string, name: string) {
  const { supabase, user } = await requireUser(PAGE);
  if (!path.startsWith(`${user.id}/`)) return { error: "Archivo inválido." };
  const { data: old } = await supabase.from("academic_records").select("document_path").eq("id", recordId).maybeSingle<{ document_path: string | null }>();
  const { error } = await supabase.from("academic_records").update({ document_path: path, document_name: name.slice(0, 200) }).eq("id", recordId);
  if (error) {
    await supabase.storage.from(ACADEMIC_BUCKET).remove([path]);
    return { error: "No se pudo guardar el documento." };
  }
  if (old?.document_path && old.document_path !== path) await supabase.storage.from(ACADEMIC_BUCKET).remove([old.document_path]);
  revalidatePath(PAGE);
  return { error: null };
}
