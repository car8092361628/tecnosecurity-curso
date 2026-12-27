"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { currentOrigin, getTenant } from "@/lib/tenant";

function safeNext(value: FormDataEntryValue | null) {
  const next = typeof value === "string" ? value : "/";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export async function signIn(formData: FormData) {
  const supabase = await createClient();
  const next = safeNext(formData.get("next"));
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
  });
  if (error) redirect(`/login?error=${encodeURIComponent("Correo o contraseña incorrectos.")}&next=${encodeURIComponent(next)}`);
  redirect(next);
}

export async function signUp(formData: FormData) {
  const supabase = await createClient();
  const tenant = await getTenant();
  const next = safeNext(formData.get("next"));
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    options: {
      data: {
        first_name: String(formData.get("first_name") ?? "").trim(),
        last_name: String(formData.get("last_name") ?? "").trim(),
        // El alumno queda inscrito en la empresa del sitio donde se registró.
        tenant_id: tenant.id,
      },
      emailRedirectTo: `${await currentOrigin()}/login`,
    },
  });
  if (error) redirect(`/login?mode=registro&error=${encodeURIComponent(error.message)}`);
  if (!data.session) redirect(`/login?info=${encodeURIComponent("Revisa tu correo para confirmar la cuenta y luego entra.")}`);
  redirect(next);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

/** Envía el correo para elegir una contraseña nueva. Siempre responde igual, exista o no la cuenta. */
export async function requestPasswordReset(formData: FormData) {
  const supabase = await createClient();
  const email = String(formData.get("email") ?? "").trim();
  if (email) {
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${await currentOrigin()}/auth/confirm?next=/nueva-contrasena`,
    });
  }
  redirect(`/recuperar?enviado=1`);
}

export async function updatePassword(formData: FormData) {
  const supabase = await createClient();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8) redirect(`/nueva-contrasena?error=${encodeURIComponent("La contraseña debe tener al menos 8 caracteres.")}`);
  if (password !== confirm) redirect(`/nueva-contrasena?error=${encodeURIComponent("Las contraseñas no coinciden.")}`);
  const { error } = await supabase.auth.updateUser({ password });
  if (error) redirect(`/nueva-contrasena?error=${encodeURIComponent("No se pudo cambiar la contraseña. Pide un enlace nuevo.")}`);
  redirect(`/mi-cuenta?ok=contrasena`);
}
