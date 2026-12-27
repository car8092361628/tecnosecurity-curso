"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { slugify } from "@/lib/slug";

const back = (msg: string) => redirect(`/admin/categorias?msg=${encodeURIComponent(msg)}`);

export async function createCategory(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const name = String(formData.get("name") ?? "").trim().slice(0, 60);
  const slug = slugify(name).slice(0, 60);
  if (name.length < 2 || slug.length < 2) back("Escribe un nombre de al menos 2 letras.");
  const { count } = await supabase.from("categories").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id);
  const { error } = await supabase.from("categories").insert({ tenant_id: tenant.id, name, slug, position: (count ?? 0) + 1 });
  if (error) back(error.code === "23505" ? "Ya existe una categoría con ese nombre." : "No se pudo crear la categoría.");
  revalidatePath("/admin/categorias");
  back("Categoría creada.");
}

export async function updateCategory(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "").trim().slice(0, 60);
  const position = Math.max(1, Number.parseInt(String(formData.get("position") ?? "1"), 10) || 1);
  if (name.length < 2) back("Escribe un nombre de al menos 2 letras.");
  const { error } = await supabase.from("categories").update({ name, position }).eq("id", id).eq("tenant_id", tenant.id);
  if (error) back("No se pudo guardar la categoría.");
  revalidatePath("/admin/categorias");
  back("Categoría guardada.");
}

export async function deleteCategory(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  const { error } = await supabase.from("categories").delete().eq("id", id).eq("tenant_id", tenant.id);
  if (error) back("No se pudo borrar la categoría.");
  revalidatePath("/admin/categorias");
  back("Categoría borrada. Sus cursos quedaron sin categoría.");
}
