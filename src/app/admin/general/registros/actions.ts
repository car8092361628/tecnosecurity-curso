"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";

const ACTIONS = ["start_review", "approve", "reject", "request_changes", "suspend", "reactivate"] as const;

const detail = (id: string) => `/admin/general/registros/${id}`;

export async function saveChecks(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id = String(formData.get("id") ?? "");
  await supabase
    .from("applications")
    .update({
      check_identity: formData.get("check_identity") === "on",
      check_documents: formData.get("check_documents") === "on",
      check_academic: formData.get("check_academic") === "on",
    })
    .eq("id", id);
  revalidatePath(detail(id));
  redirect(`${detail(id)}?ok=lista`);
}

export async function reviewApplication(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id = String(formData.get("id") ?? "");
  const action = String(formData.get("action") ?? "");
  if (!(ACTIONS as readonly string[]).includes(action)) redirect(detail(id));
  const { data, error } = await supabase.rpc("review_application", {
    p_application: id,
    p_action: action,
    p_note: String(formData.get("note") ?? "").slice(0, 1000),
  });
  if (error || data !== "ok") redirect(`${detail(id)}?error=${encodeURIComponent(error ? "No se pudo guardar la decisión." : String(data))}`);
  revalidatePath("/admin/general", "layout");
  redirect(`${detail(id)}?ok=${action}`);
}

/** Marca un registro de formación académica como verificado o no. */
export async function setAcademicVerified(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const back = String(formData.get("back") ?? "");
  await supabase
    .from("academic_records")
    .update({ verified: formData.get("verified") === "1" })
    .eq("id", String(formData.get("record_id") ?? ""));
  revalidatePath("/admin/general", "layout");
  redirect(back.startsWith("/admin/general/registros/") ? `${back}#formacion` : "/admin/general/registros");
}
