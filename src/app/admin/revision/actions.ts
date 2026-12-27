"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function reviewInstructor(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const approve = str(formData, "decision") === "approve";
  const note = str(formData, "note").slice(0, 1000);
  if (!approve && !note) redirect(`/admin/revision?error=${encodeURIComponent("Escribe el motivo del rechazo para que el instructor sepa qué corregir.")}`);
  await supabase
    .from("instructors")
    .update({ status: approve ? "approved" : "rejected", review_note: approve ? "" : note })
    .eq("user_id", str(formData, "user_id"))
    .eq("tenant_id", tenant.id);
  revalidatePath("/", "layout");
  redirect("/admin/revision?ok=1");
}

export async function reviewCourse(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const approve = str(formData, "decision") === "approve";
  const note = str(formData, "note").slice(0, 2000);
  if (!approve && !note) redirect(`/admin/revision?error=${encodeURIComponent("Escribe qué debe corregir el instructor.")}`);
  await supabase
    .from("courses")
    .update(approve ? { review_status: "approved", review_note: "", published: true } : { review_status: "returned", review_note: note })
    .eq("id", str(formData, "course_id"))
    .eq("tenant_id", tenant.id);
  revalidatePath("/", "layout");
  redirect("/admin/revision?ok=1");
}
