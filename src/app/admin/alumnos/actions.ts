"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { membersFromCsv } from "@/lib/csv";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

function back(path: string, params: Record<string, string>): never {
  redirect(`${path}?${new URLSearchParams(params)}`);
}

/** El grupo debe ser de la empresa del sitio actual. */
async function ownGroup(formData: FormData) {
  const ctx = await requireAdmin();
  const groupId = str(formData, "group_id");
  const { data: group } = await ctx.supabase.from("groups").select("id").eq("id", groupId).eq("tenant_id", ctx.tenant.id).maybeSingle();
  if (!group) back("/admin/alumnos", { error: "Ese grupo no existe." });
  return { ...ctx, groupId, path: `/admin/alumnos/grupos/${groupId}` };
}

export async function importMembers(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const file = formData.get("archivo");
  let text = str(formData, "texto");
  if (file instanceof File && file.size > 0) {
    if (file.size > 900_000) back("/admin/alumnos", { error: "El archivo es muy grande (máximo 900 KB, unos 2000 alumnos)." });
    text = await file.text();
  }
  const rows = membersFromCsv(text).filter((r) => r.email || r.first_name || r.last_name);
  if (!rows.length) back("/admin/alumnos", { error: "No encontramos filas. Usa columnas: correo, nombre, apellido, grupo." });
  if (rows.length > 2000) back("/admin/alumnos", { error: "Máximo 2000 alumnos por archivo." });
  const { data, error } = await supabase.rpc("import_members", { p_tenant: tenant.id, p_rows: rows });
  if (error) back("/admin/alumnos", { error: error.message });
  const r = data as { added: number; invited: number; errors: string[] };
  revalidatePath("/admin/alumnos");
  back("/admin/alumnos", {
    importados: String(r.added),
    invitados: String(r.invited),
    ...(r.errors.length ? { malos: r.errors.slice(0, 20).join(", ") } : {}),
  });
}

export async function deleteInvitation(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  await supabase.from("invitations").delete().eq("id", str(formData, "id")).eq("tenant_id", tenant.id);
  revalidatePath("/admin/alumnos");
  back("/admin/alumnos", { ok: "1" });
}

export async function createGroup(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const name = str(formData, "name").slice(0, 80);
  if (!name) back("/admin/alumnos", { error: "Escribe el nombre del grupo." });
  const { data, error } = await supabase.from("groups").insert({ tenant_id: tenant.id, name }).select("id").single();
  if (error) back("/admin/alumnos", { error: error.code === "23505" ? "Ya existe un grupo con ese nombre." : error.message });
  redirect(`/admin/alumnos/grupos/${data.id}`);
}

export async function renameGroup(formData: FormData) {
  const { supabase, groupId, path } = await ownGroup(formData);
  const name = str(formData, "name").slice(0, 80);
  if (!name) back(path, { error: "Escribe el nombre del grupo." });
  const { error } = await supabase.from("groups").update({ name }).eq("id", groupId);
  if (error) back(path, { error: error.code === "23505" ? "Ya existe un grupo con ese nombre." : error.message });
  revalidatePath(path);
  back(path, { ok: "1" });
}

export async function deleteGroup(formData: FormData) {
  const { supabase, groupId } = await ownGroup(formData);
  await supabase.from("groups").delete().eq("id", groupId);
  revalidatePath("/admin/alumnos");
  back("/admin/alumnos", { ok: "1" });
}

export async function addGroupMembers(formData: FormData) {
  const { supabase, groupId, path } = await ownGroup(formData);
  const users = formData.getAll("user_id").map(String).filter(Boolean);
  if (!users.length) back(path, { error: "Elige al menos una persona." });
  const { error } = await supabase
    .from("group_members")
    .upsert(users.map((user_id) => ({ group_id: groupId, user_id })), { ignoreDuplicates: true });
  if (error) back(path, { error: error.message });
  revalidatePath(path);
  back(path, { ok: "1" });
}

export async function removeGroupMember(formData: FormData) {
  const { supabase, groupId, path } = await ownGroup(formData);
  await supabase.from("group_members").delete().eq("group_id", groupId).eq("user_id", str(formData, "user_id"));
  revalidatePath(path);
  back(path, { ok: "1" });
}

export async function addGroupCourse(formData: FormData) {
  const { supabase, groupId, path } = await ownGroup(formData);
  const { error } = await supabase.from("group_courses").upsert({ group_id: groupId, course_id: str(formData, "course_id") }, { ignoreDuplicates: true });
  if (error) back(path, { error: error.message });
  revalidatePath(path);
  back(path, { ok: "curso" });
}

export async function removeGroupCourse(formData: FormData) {
  const { supabase, groupId, path } = await ownGroup(formData);
  await supabase.from("group_courses").delete().eq("group_id", groupId).eq("course_id", str(formData, "course_id"));
  revalidatePath(path);
  back(path, { ok: "1" });
}

export async function enrollMember(formData: FormData) {
  const { supabase, tenant } = await requireAdmin();
  const { error } = await supabase
    .from("enrollments")
    .upsert({ user_id: str(formData, "user_id"), course_id: str(formData, "course_id"), tenant_id: tenant.id }, { ignoreDuplicates: true });
  if (error) back("/admin/alumnos", { error: error.message.includes("row-level security") ? "No se pudo inscribir: el curso debe estar publicado y la persona debe ser de tu empresa." : error.message });
  revalidatePath("/admin/alumnos");
  back("/admin/alumnos", { ok: "inscrito" });
}
