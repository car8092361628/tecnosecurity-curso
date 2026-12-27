/** Lee un CSV sencillo (coma o punto y coma, con comillas). Devuelve filas de texto. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some(Boolean));
}

/** Escribe un CSV que Excel abre bien (BOM, punto y coma, comillas cuando hace falta). */
export function toCsv(rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    let s = v === null || v === undefined ? "" : String(v);
    // Evita que Excel interprete el texto como fórmula.
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\uFEFF" + rows.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}

const HEADERS: Record<string, "email" | "first_name" | "last_name" | "group"> = {
  correo: "email",
  "correo electronico": "email",
  email: "email",
  "e-mail": "email",
  nombre: "first_name",
  nombres: "first_name",
  first_name: "first_name",
  apellido: "last_name",
  apellidos: "last_name",
  last_name: "last_name",
  grupo: "group",
  group: "group",
  area: "group",
};

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

/**
 * Convierte el CSV de alumnos en filas {email, first_name, last_name, group}.
 * Si no hay encabezados reconocibles, se asume el orden: correo, nombre, apellido, grupo.
 */
export function membersFromCsv(text: string) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const mapped = rows[0].map((h) => HEADERS[norm(h)]);
  const hasHeader = mapped.includes("email");
  const columns = hasHeader ? mapped : (["email", "first_name", "last_name", "group"] as const);
  return (hasHeader ? rows.slice(1) : rows).map((r) => {
    const out = { email: "", first_name: "", last_name: "", group: "" };
    columns.forEach((key, i) => {
      if (key && r[i] !== undefined && !out[key]) out[key] = r[i];
    });
    return out;
  });
}
