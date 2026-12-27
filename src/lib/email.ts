/**
 * Envío de correos con Resend (https://resend.com). Necesita en Vercel:
 * RESEND_API_KEY y EMAIL_FROM (por ejemplo "TecnoSecurity <avisos@tu-dominio.com>", con el dominio verificado en Resend).
 * Si faltan, la plataforma sigue funcionando y simplemente no envía correos.
 */
export function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export async function sendEmail(to: string, subject: string, text: string): Promise<{ error: string | null }> {
  if (!isEmailConfigured()) return { error: "El envío de correos no está configurado." };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error("Resend respondió", res.status, await res.text().catch(() => ""));
      return { error: "No se pudo enviar el correo." };
    }
    return { error: null };
  } catch (e) {
    console.error("Fallo al enviar correo", e);
    return { error: "No se pudo enviar el correo." };
  }
}
