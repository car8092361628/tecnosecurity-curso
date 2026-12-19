import { PDFDocument, StandardFonts, rgb, type RGB } from "pdf-lib";
import QRCode from "qrcode";
import { MODALITY_LABEL, formatDate, verifyUrl } from "@/lib/certificates";
import { LOGO_JPEG_BASE64 } from "@/lib/logo-data";
import type { Tenant } from "@/lib/tenant";

export type CertificateData = {
  code: string;
  first_name: string;
  last_name: string;
  course_title: string;
  modality: string;
  hours: number | null;
  issued_at: string;
  expires_at: string;
};

function hexToRgb(hex: string, fallback: RGB) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255) : fallback;
}

// Logo de la empresa: el de TecnoSecurity va incrustado; el de las demás se descarga de su URL (PNG o JPG).
async function loadLogo(pdf: PDFDocument, tenant: Pick<Tenant, "logo_url">, origin: string) {
  if (!tenant.logo_url) return null;
  if (tenant.logo_url === "/logo.png") return pdf.embedJpg(Buffer.from(LOGO_JPEG_BASE64, "base64"));
  try {
    const res = await fetch(new URL(tenant.logo_url, origin), { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await pdf.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await pdf.embedJpg(bytes);
  } catch {
    // Sin logo si no se puede descargar
  }
  return null;
}

export async function renderCertificatePdf(
  cert: CertificateData,
  tenant: Pick<Tenant, "name" | "logo_url" | "color_from" | "color_to">,
  origin: string,
) {
  const link = verifyUrl(origin, cert.code);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Certificado ${cert.code}`);
  pdf.setAuthor(tenant.name);
  const page = pdf.addPage([842, 595]); // A4 horizontal
  const { width, height } = page.getSize();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.059, 0.165, 0.267);
  const blue = hexToRgb(tenant.color_from, rgb(0.016, 0.4, 0.694));
  const green = hexToRgb(tenant.color_to, rgb(0.004, 0.604, 0.251));
  const teal = rgb((blue.red + green.red) / 2, (blue.green + green.green) / 2, (blue.blue + green.blue) / 2);
  const brand = blue;
  const gray = rgb(0.4, 0.45, 0.5);

  page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(1, 1, 1) });
  // Franja superior con degradado azul -> verde (como el logo)
  const steps = 60;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    const [a, b, u] = t < 0.5 ? [blue, teal, t * 2] : [teal, green, (t - 0.5) * 2];
    const mix = (k: "red" | "green" | "blue") => (a as RGB)[k] + ((b as RGB)[k] - (a as RGB)[k]) * u;
    page.drawRectangle({ x: (width / steps) * i, y: height - 12, width: width / steps + 1, height: 12, color: rgb(mix("red"), mix("green"), mix("blue")) });
    page.drawRectangle({ x: (width / steps) * i, y: 0, width: width / steps + 1, height: 6, color: rgb(mix("red"), mix("green"), mix("blue")) });
  }
  const logo = await loadLogo(pdf, tenant, origin);
  if (logo) {
    const scale = Math.min(62 / logo.width, 62 / logo.height);
    page.drawImage(logo, { x: 50, y: height - 92, width: logo.width * scale, height: logo.height * scale });
  }
  const nameSize = Math.min(26, (width - 250) / Math.max(1, bold.widthOfTextAtSize(tenant.name, 1)));
  page.drawText(tenant.name, { x: logo ? 124 : 50, y: height - 70, size: nameSize, font: bold, color: blue });

  const center = (text: string, y: number, size: number, font = regular, color = ink) => {
    const w = font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: (width - w) / 2, y, size, font, color });
  };

  center("CERTIFICADO DE APROBACIÓN", height - 160, 16, bold, brand);
  center("Se certifica que", height - 205, 14, regular, gray);
  center(`${cert.first_name} ${cert.last_name}`.toUpperCase(), height - 250, 30, bold);
  center("aprobó el curso", height - 290, 14, regular, gray);
  center(cert.course_title, height - 330, 22, bold);
  const details = [
    `Modalidad: ${MODALITY_LABEL[cert.modality] ?? cert.modality}`,
    cert.hours ? `Intensidad: ${cert.hours} horas` : null,
  ].filter(Boolean).join("   ·   ");
  center(details, height - 365, 12, regular, gray);

  page.drawText(`Emitido: ${formatDate(cert.issued_at)}`, { x: 50, y: 95, size: 11, font: regular, color: ink });
  page.drawText(`Vigente hasta: ${formatDate(cert.expires_at)}`, { x: 50, y: 77, size: 11, font: regular, color: ink });
  page.drawText(`Código: ${cert.code}`, { x: 50, y: 59, size: 11, font: bold, color: ink });
  page.drawText(`Verifica su autenticidad en ${link}`, { x: 50, y: 38, size: 9, font: regular, color: gray });

  const qrPng = await QRCode.toBuffer(link, { margin: 1, width: 300 });
  const qr = await pdf.embedPng(qrPng);
  page.drawImage(qr, { x: width - 160, y: 30, width: 115, height: 115 });

  return pdf.save();
}
