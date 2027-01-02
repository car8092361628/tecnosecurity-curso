"use server";

import { getT } from "@/i18n/server";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { d1Binding } from "@/lib/d1/conexion";
import { cleanCode, mfaState } from "@/lib/mfa";
import { safePath } from "@/lib/safe-path";
import { createClient } from "@/lib/supabase/server";
import { currentOrigin, getTenant } from "@/lib/tenant";

export async function signIn(formData: FormData) {
  const { t } = await getT();
  const supabase = await createClient();
  const next = safePath(formData.get("next"));
  const email = String(formData.get("email") ?? "");
  const { error } = await supabase.auth.signInWithPassword({ email, password: String(formData.get("password") ?? "") });
  // La contraseña es correcta pero falta confirmar el correo: se envía un código y se pide.
  if (error?.code === "email_not_confirmed" && d1Binding()) {
    await rememberConfirmEmail(email.trim());
    await supabase.auth.resend({ type: "signup", email });
    redirect(`/confirmar-correo?next=${encodeURIComponent(next)}`);
  }
  if (error) redirect(`/login?error=${encodeURIComponent(t("Correo o contraseña incorrectos."))}&next=${encodeURIComponent(next)}`);
  // Segundo paso: quien activó la app autenticadora escribe su código.
  if ((await mfaState(supabase)).needsCode) redirect(`/mfa?next=${encodeURIComponent(next)}`);
  redirect(next);
}

/** Correo que espera su código de confirmación (cookie privada; no va en la dirección de la página). */
const CONFIRM_COOKIE = "ts_confirmar";

async function rememberConfirmEmail(email: string) {
  (await cookies()).set(CONFIRM_COOKIE, email, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 });
}

export async function pendingConfirmEmail() {
  return (await cookies()).get(CONFIRM_COOKIE)?.value ?? "";
}

/** Confirma la cuenta nueva con el código de 6 dígitos que llegó al correo. */
export async function confirmEmailCode(formData: FormData) {
  const next = safePath(formData.get("next"));
  const email = await pendingConfirmEmail();
  const token = cleanCode(formData.get("code"));
  const back = (msg: string) => redirect(`/confirmar-correo?next=${encodeURIComponent(next)}&error=${encodeURIComponent(msg)}`);
  if (!email) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (token.length < 6) back("Escribe el código completo que te llegó al correo.");
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) back("El código no es correcto o ya venció. Revisa el último correo o pide uno nuevo.");
  (await cookies()).delete(CONFIRM_COOKIE);
  redirect(next);
}

/** Vuelve a enviar el código. Supabase limita cuántas veces se puede pedir seguido. */
export async function resendEmailCode(formData: FormData) {
  const next = safePath(formData.get("next"));
  const email = await pendingConfirmEmail();
  if (!email) redirect(`/login?next=${encodeURIComponent(next)}`);
  const supabase = await createClient();
  const { error } = await supabase.auth.resend({ type: "signup", email, options: { emailRedirectTo: `${await currentOrigin()}/login?next=${encodeURIComponent(next)}` } });
  const q = error ? `error=${encodeURIComponent("Espere un minuto antes de pedir otro código.")}` : "enviado=1";
  redirect(`/confirmar-correo?next=${encodeURIComponent(next)}&${q}`);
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
  const next = role === "instructor" || role === "empresa" ? `/registro/${role}` : safePath(formData.get("next"));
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
  if (error) {
    // Los límites de envío de Supabase llegan en inglés: los explicamos.
    const msg = /rate limit/i.test(error.message)
      ? "Se enviaron demasiados correos en poco tiempo. Espera unos minutos e inténtalo de nuevo."
      : /security purposes/i.test(error.message)
        ? "Espera un minuto antes de intentarlo de nuevo."
        : error.code === "weak_password"
          ? "Elige una contraseña más segura, de al menos 8 caracteres."
          : "No se pudo crear la cuenta. Revisa tus datos o entra si ya tienes una.";
    // El detalle queda solo en el registro del servidor: podría revelar si un correo ya existe.
    console.warn("sign up failed", error.code ?? error.status);
    redirect(`/login?mode=registro&role=${encodeURIComponent(role)}&error=${encodeURIComponent(t(msg))}`);
  }
  if (!data.session) {
    // La cuenta queda pendiente hasta escribir el código que llegó al correo (o abrir el enlace).
    await rememberConfirmEmail(String(formData.get("email") ?? "").trim());
    redirect(`/confirmar-correo?next=${encodeURIComponent(next)}`);
  }
  redirect(next);
}

/** Entrar o crear la cuenta con Google o Apple. */
export async function signInWithProvider(formData: FormData) {
  const { t } = await getT();
  const provider = formData.get("provider") === "apple" ? "apple" : "google";
  const role = String(formData.get("role") ?? "alumno");
  const next = role === "instructor" || role === "empresa" ? `/registro/${role}` : safePath(formData.get("next"));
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
