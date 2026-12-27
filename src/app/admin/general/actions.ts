"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";

const back = (formData: FormData) => {
  const to = String(formData.get("back") ?? "");
  return to.startsWith("/admin/general") ? to : "/admin/general/errores";
};

export async function setErrorResolved(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;
  await supabase.from("app_errors").update({ resolved: formData.get("resolved") === "1" }).eq("id", id);
  revalidatePath("/admin/general", "layout");
  redirect(back(formData));
}

export async function deleteError(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;
  await supabase.from("app_errors").delete().eq("id", id);
  revalidatePath("/admin/general", "layout");
  redirect(back(formData));
}

export async function resolveAllErrors(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  await supabase.from("app_errors").update({ resolved: true }).eq("resolved", false);
  revalidatePath("/admin/general", "layout");
  redirect(back(formData));
}

export async function purgeOld(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const { data, error } = await supabase.rpc("admin_purge_old");
  revalidatePath("/admin/general", "layout");
  const r = (data ?? {}) as { views?: number; errors?: number };
  const msg = error ? `error=${encodeURIComponent(error.message)}` : `ok=${encodeURIComponent(`Se quitaron ${r.views ?? 0} visitas antiguas y ${r.errors ?? 0} errores resueltos antiguos.`)}`;
  redirect(`${back(formData)}?${msg}`);
}

const LEAD_STATUS = new Set(["nuevo", "contactado", "cerrado"]);

export async function updateLead(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id = Number(formData.get("id"));
  const status = String(formData.get("status") ?? "");
  if (!Number.isInteger(id) || !LEAD_STATUS.has(status)) return;
  await supabase
    .from("sales_leads")
    .update({ status, notes: String(formData.get("notes") ?? "").trim().slice(0, 2000) })
    .eq("id", id);
  revalidatePath("/admin/general", "layout");
  redirect(back(formData));
}

export async function deleteLead(formData: FormData) {
  const { supabase } = await requireSuperAdmin();
  const id = Number(formData.get("id"));
  if (!Number.isInteger(id)) return;
  await supabase.from("sales_leads").delete().eq("id", id);
  revalidatePath("/admin/general", "layout");
  redirect(back(formData));
}
