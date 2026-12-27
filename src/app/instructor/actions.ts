"use server";

import { redirect } from "next/navigation";
import { requireInstructor } from "@/lib/auth";
import { slugify } from "@/lib/slug";

export async function createInstructorCourse(formData: FormData) {
  const { supabase, tenant, user } = await requireInstructor();
  const title = String(formData.get("title") ?? "").trim();
  if (!title) redirect("/instructor");
  const slug = `${slugify(title).slice(0, 60) || "curso"}-${crypto.randomUUID().slice(0, 4)}`;
  const { data, error } = await supabase
    .from("courses")
    .insert({ tenant_id: tenant.id, instructor_id: user.id, title, slug, summary: String(formData.get("summary") ?? "").trim() })
    .select("id")
    .single();
  if (error) redirect(`/instructor?error=${encodeURIComponent(error.message)}`);
  redirect(`/instructor/cursos/${data.id}`);
}
