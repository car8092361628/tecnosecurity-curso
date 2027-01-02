import { PDFDocument, StandardFonts, rgb, type PDFFont, type RGB } from "pdf-lib";
import QRCode from "qrcode";
import { LOGOS_ROUTE, readLogo } from "@/lib/archivos/almacen";
import { MODALITY_LABEL, formatDate, verifyUrl } from "@/lib/certificates";
import { fileStore } from "@/lib/d1/conexion";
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

async function logoBytes(url: string, origin: string): Promise<Uint8Array | null> {
  const store = url.startsWith(LOGOS_ROUTE) ? fileStore() : undefined;
  if (store) return readLogo(store.files, url);
  const res = await fetch(new URL(url, origin), { signal: AbortSignal.timeout(5000) });
  return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
}

// Logo de la empresa: el de TecnoSecurity va incrustado; el de las demás se descarga de su URL (PNG o JPG).
async function loadLogo(pdf: PDFDocument, tenant: Pick<Tenant, "logo_url">, origin: string) {
  if (!tenant.logo_url) return null;
  if (tenant.logo_url === "/logo.png") return pdf.embedJpg(Buffer.from(LOGO_JPEG_BASE64, "base64"));
  try {
    const bytes = await logoBytes(tenant.logo_url, origin);
    if (!bytes) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await pdf.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await pdf.embedJpg(bytes);
  } catch {
    // Sin logo si no se puede descargar
  }
  return null;
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(next, size) > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderCertificatePdf(
  cert: CertificateData,
  tenant: Pick<Tenant, "name" | "logo_url" | "color_from" | "color_to">,
  origin: string,
  verifyLink?: string,
  identity?: string,
) {
  const link = verifyLink ?? verifyUrl(origin, cert.code);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Certificado ${cert.code}`);
  pdf.setAuthor(tenant.name);
  pdf.setSubject(`${cert.course_title} - ${cert.first_name} ${cert.last_name}`);
  const page = pdf.addPage([842, 595]); // A4 horizontal
  const { width, height } = page.getSize();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const serif = await pdf.embedFont(StandardFonts.TimesRoman);
  const serifItalic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const serifBoldItalic = await pdf.embedFont(StandardFonts.TimesRomanBoldItalic);
  const ink = rgb(0.059, 0.165, 0.267);
  const blue = hexToRgb(tenant.color_from, rgb(0.016, 0.4, 0.694));
  const green = hexToRgb(tenant.color_to, rgb(0.004, 0.604, 0.251));
  const gray = rgb(0.38, 0.43, 0.49);
  const light = rgb(0.85, 0.88, 0.91);
  const mixColor = (a: RGB, b: RGB, u: number) =>
    rgb(a.red + (b.red - a.red) * u, a.green + (b.green - a.green) * u, a.blue + (b.blue - a.blue) * u);
  const tint = (c: RGB, u: number) => mixColor(c, rgb(1, 1, 1), u);

  // Fondo con un tono muy suave y marco doble con los colores de la empresa
  page.drawRectangle({ x: 0, y: 0, width, height, color: tint(blue, 0.965) });
  page.drawRectangle({ x: 22, y: 22, width: width - 44, height: height - 44, color: rgb(1, 1, 1) });
  const steps = 80;
  for (let i = 0; i < steps; i++) {
    const c = mixColor(blue, green, i / (steps - 1));
    const x = 22 + ((width - 44) / steps) * i;
    page.drawRectangle({ x, y: height - 30, width: (width - 44) / steps + 0.6, height: 8, color: c });
    page.drawRectangle({ x, y: 22, width: (width - 44) / steps + 0.6, height: 8, color: c });
  }
  page.drawRectangle({ x: 22, y: 22, width: width - 44, height: height - 44, borderColor: blue, borderWidth: 1.2 });
  page.drawRectangle({ x: 38, y: 40, width: width - 76, height: height - 80, borderColor: light, borderWidth: 0.8 });
  // Esquinas decorativas
  for (const [cx, cy, sx, sy] of [[38, 40, 1, 1], [width - 38, 40, -1, 1], [38, height - 40, 1, -1], [width - 38, height - 40, -1, -1]]) {
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx + 34 * sx, y: cy }, thickness: 2.4, color: green });
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy + 34 * sy }, thickness: 2.4, color: green });
  }

  const center = (text: string, y: number, size: number, font: PDFFont = regular, color: RGB = ink, cx = width / 2) => {
    const w = font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: cx - w / 2, y, size, font, color });
  };
  // Texto con letras espaciadas (para el título)
  const spaced = (text: string, y: number, size: number, font: PDFFont, color: RGB, gap: number) => {
    const chars = [...text];
    const total = chars.reduce((sum, ch) => sum + font.widthOfTextAtSize(ch, size), 0) + gap * (chars.length - 1);
    let x = (width - total) / 2;
    for (const ch of chars) {
      page.drawText(ch, { x, y, size, font, color });
      x += font.widthOfTextAtSize(ch, size) + gap;
    }
  };

  // Encabezado: logo y nombre de la empresa, centrados
  const logo = await loadLogo(pdf, tenant, origin);
  let top = height - 62;
  if (logo) {
    const scale = Math.min(150 / logo.width, 54 / logo.height);
    const w = logo.width * scale;
    const h = logo.height * scale;
    page.drawImage(logo, { x: (width - w) / 2, y: top - h, width: w, height: h });
    top -= h + 18;
  }
  const nameSize = Math.min(15, (width - 200) / Math.max(1, bold.widthOfTextAtSize(tenant.name.toUpperCase(), 1)));
  spaced(tenant.name.toUpperCase(), top - 4, nameSize, bold, blue, 1.6);
  if (identity) {
    const idSize = Math.min(9, (width - 200) / Math.max(1, regular.widthOfTextAtSize(identity, 1)));
    center(identity, top - 17, idSize, regular, gray);
    top -= 8;
  }
  top -= 48;

  spaced("CERTIFICADO", top, 34, serif, ink, 7);
  top -= 26;
  spaced("DE APROBACIÓN", top, 12, bold, green, 4);
  top -= 36;

  center("Se otorga el presente certificado a", top, 14, serifItalic, gray);
  top -= 46;
  const fullName = `${cert.first_name} ${cert.last_name}`.trim();
  const studentSize = Math.min(40, (width - 220) / Math.max(1, serifBoldItalic.widthOfTextAtSize(fullName, 1)));
  center(fullName, top, studentSize, serifBoldItalic, ink);
  top -= 14;
  page.drawLine({ start: { x: width / 2 - 210, y: top }, end: { x: width / 2 + 210, y: top }, thickness: 0.8, color: light });
  page.drawCircle({ x: width / 2, y: top, size: 2.4, color: green });
  top -= 28;

  center("por haber aprobado satisfactoriamente el curso", top, 13, serifItalic, gray);
  top -= 30;
  // Dos líneas parejas si el título no cabe en una
  let titleLines = wrap(cert.course_title, bold, 19, width - 260);
  if (titleLines.length === 2) {
    const half = bold.widthOfTextAtSize(cert.course_title, 19) / 2;
    for (let w = half; w < width - 260; w += 10) {
      const tryLines = wrap(cert.course_title, bold, 19, w);
      if (tryLines.length === 2) { titleLines = tryLines; break; }
    }
  }
  titleLines = titleLines.slice(0, 2);
  for (const line of titleLines) {
    center(line, top, 19, bold, blue);
    top -= 24;
  }
  const details = [
    `Modalidad ${(MODALITY_LABEL[cert.modality] ?? cert.modality).toLowerCase()}`,
    cert.hours ? `${cert.hours} horas académicas` : null,
    `Emitido el ${formatDate(cert.issued_at)}`,
  ].filter(Boolean).join("   ·   ");
  center(details, top - 2, 11, regular, gray);

  // Pie: firma, sello y QR
  const baseY = 84;
  const signX = 200;
  page.drawLine({ start: { x: signX - 95, y: baseY + 40 }, end: { x: signX + 95, y: baseY + 40 }, thickness: 0.8, color: ink });
  center("Dirección académica", baseY + 24, 11, bold, ink, signX);
  center(tenant.name, baseY + 10, 10, regular, gray, signX);

  // Sello
  const sx = width / 2;
  const sy = baseY + 38;
  page.drawCircle({ x: sx, y: sy, size: 40, color: tint(green, 0.88), borderColor: green, borderWidth: 1.6 });
  page.drawCircle({ x: sx, y: sy, size: 33, borderColor: green, borderWidth: 0.6 });
  center("CERTIFICADO", sy + 9, 7.5, bold, green, sx);
  center("VERIFICABLE", sy - 2, 7.5, bold, green, sx);
  center(cert.code, sy - 15, 6.5, regular, ink, sx);

  // QR con código
  const qrPng = await QRCode.toBuffer(link, { margin: 1, width: 300, color: { dark: "#0f2a44", light: "#ffffff" } });
  const qr = await pdf.embedPng(qrPng);
  const qrSize = 72;
  const qrX = width - 200 - qrSize / 2;
  page.drawImage(qr, { x: qrX, y: baseY + 4, width: qrSize, height: qrSize });
  center(`Código: ${cert.code}`, baseY - 8, 9.5, bold, ink, width - 200);
  center(`Vigente hasta el ${formatDate(cert.expires_at)}`, baseY - 21, 8.5, regular, gray, width - 200);

  center(`Verifica la autenticidad de este certificado en ${link}`, 48, 8, regular, gray);

  return pdf.save();
}
