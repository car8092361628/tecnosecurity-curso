import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";
import { MODALITY_LABEL, formatDate, verifyUrl } from "@/lib/certificates";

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
  const ink = rgb(0.043, 0.071, 0.125);
  const brand = rgb(0.02, 0.588, 0.412);
  const gray = rgb(0.4, 0.45, 0.5);

  page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(1, 1, 1) });
  page.drawRectangle({ x: 0, y: height - 90, width, height: 90, color: ink });
  page.drawRectangle({ x: 0, y: height - 96, width, height: 6, color: brand });
  page.drawText("TecnoSecurity", { x: 50, y: height - 58, size: 28, font: bold, color: rgb(1, 1, 1) });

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
