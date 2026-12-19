import { PDFDocument, StandardFonts, rgb, type RGB } from "pdf-lib";
import QRCode from "qrcode";
import { MODALITY_LABEL, formatDate, verifyUrl } from "@/lib/certificates";
import { LOGO_JPEG_BASE64 } from "@/lib/logo-data";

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

export async function renderCertificatePdf(cert: CertificateData) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Certificado ${cert.code}`);
  pdf.setAuthor("TecnoSecurity");
  const page = pdf.addPage([842, 595]); // A4 horizontal
  const { width, height } = page.getSize();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.059, 0.165, 0.267);
  const blue = rgb(0.016, 0.4, 0.694);
  const teal = rgb(0, 0.604, 0.557);
  const green = rgb(0.004, 0.604, 0.251);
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
  const logo = await pdf.embedJpg(Buffer.from(LOGO_JPEG_BASE64, "base64"));
  page.drawImage(logo, { x: 50, y: height - 92, width: 62, height: 62 });
  page.drawText("TecnoSecurity", { x: 124, y: height - 70, size: 26, font: bold, color: blue });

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
  page.drawText(`Verifica su autenticidad en ${verifyUrl(cert.code)}`, { x: 50, y: 38, size: 9, font: regular, color: gray });

  const qrPng = await QRCode.toBuffer(verifyUrl(cert.code), { margin: 1, width: 300 });
  const qr = await pdf.embedPng(qrPng);
  page.drawImage(qr, { x: width - 160, y: 30, width: 115, height: 115 });

  return pdf.save();
}
