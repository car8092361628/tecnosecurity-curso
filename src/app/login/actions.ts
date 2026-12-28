"use server";

import { getT } from "@/i18n/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { currentOrigin, getTenant } from "@/lib/tenant";

function safeNext(value: FormDataEntryValue | null) {
  const next = typeof value === "string" ? value : "/";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export async function signIn(formData: FormData) {
  const { t } = await getT();
  const supabase = await createClient();
  const next = safeNext(formData.get("next"));
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
  });
  if (error) redirect(`/login?error=${encodeURIComponent(t("Correo o contraseña incorrectos."))}&next=${encodeURIComponent(next)}`);
  redirect(next);
}

export async function signUp(formData: FormData) {
  const { t } = await getT();
  const supabase = await createClient();
  const tenant = await getTenant();
  const role = String(formData.get("role") ?? "alumno");
  // Instructor y empresa siguen a su solicitud; el alumno vuelve a donde estaba.
  const companyName = String(formData.get("company_name") ?? "").trim().slice(0, 80);
  if (role === "empresa" && companyName.length < 2) {
    redirect(`/login?mode=registro&role=empresa&error=${encodeURIComponent(t("Escribe el nombre de la empresa."))}`);
  }
  const next = role === "instructor" || role === "empresa" ? `/registro/${role}` : safeNext(formData.get("next"));
  const { data, error } = await supabase.auth.signUp({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    options: {
      data: {
        first_name: String(formData.get("first_name") ?? "").trim(),
        last_name: String(formData.get("last_name") ?? "").trim(),
        ...(role === "empresa" ? { company_name: companyName } : {}),
        // El alumno queda inscrito en la empresa del sitio donde se registró.
        tenant_id: tenant.id,
      },
      emailRedirectTo: `${await currentOrigin()}/login?next=${encodeURIComponent(next)}`,
    },
  });
  if (error) redirect(`/login?mode=registro&role=${encodeURIComponent(role)}&error=${encodeURIComponent(error.message)}`);
  if (!data.session) {
    const info = next.startsWith("/registro/")
      ? t("Revisa tu correo para confirmar la cuenta. Luego entra y completa tu solicitud.")
      : t("Revisa tu correo para confirmar la cuenta y luego entra.");
    redirect(`/login?info=${encodeURIComponent(info)}&next=${encodeURIComponent(next)}`);
  }
  redirect(next);
}

/** Entrar o crear la cuenta con Google o Apple. */
export async function signInWithProvider(formData: FormData) {
  const { t } = await getT();
  const provider = formData.get("provider") === "apple" ? "apple" : "google";
  const role = String(formData.get("role") ?? "alumno");
  const next = role === "instructor" || role === "empresa" ? `/registro/${role}` : safeNext(formData.get("next"));
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: `${await currentOrigin()}/auth/confirm?next=${encodeURIComponent(next)}` },
  });
  if (error || !data.url) {
    redirect(`/login?error=${encodeURIComponent(t("No se pudo iniciar sesión con ese servicio. Prueba con tu correo."))}&next=${encodeURIComponent(next)}`);
  }
  redirect(data.url);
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
  const { t } = await getT();
  const supabase = await createClient();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8) redirect(`/nueva-contrasena?error=${encodeURIComponent(t("La contraseña debe tener al menos 8 caracteres."))}`);
  if (password !== confirm) redirect(`/nueva-contrasena?error=${encodeURIComponent(t("Las contraseñas no coinciden."))}`);
  const { error } = await supabase.auth.updateUser({ password });
  if (error) redirect(`/nueva-contrasena?error=${encodeURIComponent(t("No se pudo cambiar la contraseña. Pide un enlace nuevo."))}`);
  redirect(`/mi-cuenta?ok=contrasena`);
}
