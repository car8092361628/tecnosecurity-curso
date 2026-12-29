"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { cleanCode, mfaState, verifiedTotp } from "@/lib/mfa";
import { safePath } from "@/lib/safe-path";

/** Segundo paso al entrar: código de 6 dígitos de la app autenticadora. */
export async function verifyMfa(formData: FormData) {
  const next = safePath(formData.get("next"));
  const code = cleanCode(formData.get("code"));
  const supabase = await createClient();
  const [factor] = await verifiedTotp(supabase);
  if (!factor) redirect(next);
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) redirect(`/mfa?next=${encodeURIComponent(next)}&error=1`);
  redirect(next);
}

export type EnrollStart = { factorId: string; qr: string; secret: string } | { error: string };

/** Empieza a activar la app: devuelve el QR para escanear. Borra intentos anteriores sin terminar. */
export async function startTotpEnroll(): Promise<EnrollStart> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: "Tu sesión venció. Vuelve a entrar." };
  const { data: list } = await supabase.auth.mfa.listFactors();
  for (const f of list?.all ?? []) {
    if (f.factor_type === "totp" && f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `App ${new Date().toISOString().slice(0, 16)}` });
  if (error || !data) return { error: "No se pudo iniciar la activación. Inténtalo de nuevo en un momento." };
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** Termina la activación con el primer código que muestra la app. */
export async function confirmTotpEnroll(factorId: string, rawCode: string, rawNext: string): Promise<{ error: string } | void> {
  const code = rawCode.replace(/\D/g, "");
  if (code.length !== 6) return { error: "Escribe los 6 dígitos que muestra la app." };
  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) return { error: "El código no coincide. Revisa que la hora del teléfono sea automática y escribe el código actual." };
  revalidatePath("/", "layout");
  redirect(safePath(rawNext, "/mi-cuenta/seguridad?ok=1"));
}

/** Quita una app autenticadora. Supabase exige haber escrito el código en esta sesión (aal2). */
export async function removeTotp(formData: FormData) {
  const supabase = await createClient();
  const factorId = String(formData.get("factor_id") ?? "");
  if ((await mfaState(supabase)).current !== "aal2") redirect("/mfa?next=/mi-cuenta/seguridad");
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  // La sesión sigue en aal2 hasta renovarse; refrescarla la deja en aal1 para que no quede "verificada" sin app.
  if (!error) await supabase.auth.refreshSession();
  redirect(`/mi-cuenta/seguridad?${error ? "error=quitar" : "quitada=1"}`);
}
