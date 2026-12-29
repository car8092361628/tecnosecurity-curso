import { getT } from "@/i18n/server";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { certificateStatus, normalizeCode, normalizeName } from "@/lib/certificates";
import { renderCertificatePdf } from "@/lib/pdf";
import { certificateIssuer, currentOrigin, getTenant, identityLabel, publicVerifyUrl } from "@/lib/tenant";

// Descarga del PDF: requiere el código y el primer apellido (como protección básica).
export async function GET(request: Request, ctx: RouteContext<"/api/certificados/[code]/pdf">) {
  if (!isSupabaseConfigured()) return new Response("No configurado", { status: 503 });
  const { t } = await getT();
  const { code } = await ctx.params;
  const apellido = new URL(request.url).searchParams.get("apellido") ?? "";
  const supabase = await createClient();
  const tenant = await getTenant();
  const { data } = await supabase.rpc("verify_certificate", { p_code: normalizeCode(code), p_tenant: tenant.id });
  const cert = Array.isArray(data) ? data[0] : null;

  const firstLastName = normalizeName(cert?.last_name ?? "").split(/\s+/)[0];
  if (!cert || !firstLastName || normalizeName(apellido).split(/\s+/)[0] !== firstLastName) {
    return new Response(t("No encontramos un certificado con ese código y apellido."), { status: 404 });
  }
  if (certificateStatus(cert) === "revocado") {
    return new Response(t("Este certificado fue revocado."), { status: 410 });
  }

  const bytes = await renderCertificatePdf(cert, tenant, await currentOrigin(), await publicVerifyUrl(tenant, cert.code), identityLabel(await certificateIssuer(tenant.id, cert.code), true));
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="certificado-${cert.code}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
