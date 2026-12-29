import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isAdminClientConfigured } from "@/lib/supabase/admin";
import { formatPrice } from "@/lib/paypal";
import { whatsappUrl } from "@/lib/whatsapp";

/**
 * Pago por transferencia: el alumno pide un código y escribe por WhatsApp; el administrador confirma en Ventas
 * cuando ve el dinero. En payments es provider "transferencia" y, mientras nadie la confirme, status "pending".
 */
export const TRANSFER = "transferencia";

export type TransferRequest = { code: string; url: string; amountLabel: string };

/** WhatsApp de cobros de la empresa, o null si no lo configuró (o falta 08_transferencias.sql). */
export async function transferWhatsapp(supabase: SupabaseClient, tenantId: string): Promise<string | null> {
  if (!isAdminClientConfigured()) return null;
  const { data } = await supabase.from("tenants").select("whatsapp").eq("id", tenantId).maybeSingle<{ whatsapp: string | null }>();
  return data?.whatsapp || null;
}

// Sin letras ni números que se confundan al dictarlos (0/O, 1/I/L).
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newTransferCode = () => `TR-${Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;

/** El mensaje va siempre en español: lo lee quien cobra. */
export function transferRequest(whatsapp: string, p: { provider_order_id: string; course_title: string; amount_cents: number; currency: string }): TransferRequest {
  const amountLabel = formatPrice(p.amount_cents, p.currency);
  return {
    code: p.provider_order_id,
    amountLabel,
    url: whatsappUrl(whatsapp, `Hola, quiero pagar por transferencia el curso «${p.course_title}» (${amountLabel}). Mi código de solicitud es ${p.provider_order_id}. ¿Me envían los datos de la cuenta?`),
  };
}
