import type { SupabaseClient } from "@supabase/supabase-js";

export type MfaState = {
  /** Nivel de la sesión: aal1 = solo contraseña (o Google), aal2 = además el código de la app. */
  current: "aal1" | "aal2" | null;
  /** Si la persona tiene al menos una app autenticadora confirmada. */
  hasFactor: boolean;
  /** Le falta escribir el código de su app en esta sesión. */
  needsCode: boolean;
};

export async function mfaState(supabase: SupabaseClient): Promise<MfaState> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) return { current: null, hasFactor: false, needsCode: false };
  const current = data.currentLevel === "aal2" ? "aal2" : data.currentLevel === "aal1" ? "aal1" : null;
  const hasFactor = data.nextLevel === "aal2";
  return { current, hasFactor, needsCode: hasFactor && current !== "aal2" };
}

/** Apps autenticadoras (TOTP) confirmadas de la persona. */
export async function verifiedTotp(supabase: SupabaseClient) {
  const { data } = await supabase.auth.mfa.listFactors();
  return (data?.totp ?? []).filter((f) => f.status === "verified");
}

/** Normaliza el código que escribe la persona: solo dígitos. */
export const cleanCode = (value: FormDataEntryValue | null) => String(value ?? "").replace(/\D/g, "").slice(0, 10);

/**
 * Autorización para una acción delicada: comprueba un código recién generado por la app de la persona, aunque ya lo
 * haya escrito al entrar. Devuelve qué falta o null si quedó autorizada.
 */
export async function authorizeWithCode(supabase: SupabaseClient, value: FormDataEntryValue | null): Promise<string | null> {
  const code = cleanCode(value);
  if (code.length !== 6) return "Escribe los 6 dígitos que muestra tu app autenticadora.";
  const factors = await verifiedTotp(supabase);
  if (!factors.length) return "Primero activa tu app autenticadora en Mi cuenta > Seguridad.";
  for (const { id } of factors) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code });
    if (!error) return null;
    if (error.status === 429) return "Demasiados intentos. Espera unos minutos y vuelve a probar.";
  }
  return "El código no es correcto o ya se usó. Espera a que la app muestre uno nuevo.";
}
