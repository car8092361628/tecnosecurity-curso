import type { SupabaseClient } from "@supabase/supabase-js";

/** Rutas internas seguras para volver después de un paso de seguridad. */
export function safePath(value: unknown, fallback = "/") {
  const v = typeof value === "string" ? value : "";
  return v.startsWith("/") && !v.startsWith("//") ? v : fallback;
}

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
