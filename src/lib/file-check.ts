/**
 * Comprueba que el contenido de un archivo sea lo que dice su nombre, leyendo sus primeros bytes.
 * No es un antivirus: evita, por ejemplo, un programa o una página web guardados como "tarea.pdf".
 */
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const starts = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v);
const zip = (b: Uint8Array) => starts(b, 0x50, 0x4b, 0x03, 0x04) || starts(b, 0x50, 0x4b, 0x05, 0x06);

const CHECKS: Record<string, (b: Uint8Array) => boolean> = {
  pdf: (b) => ascii(b, 0, 1024).includes("%PDF-"),
  png: (b) => starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  jpg: (b) => starts(b, 0xff, 0xd8, 0xff),
  jpeg: (b) => starts(b, 0xff, 0xd8, 0xff),
  webp: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  mp4: (b) => ascii(b, 4, 8) === "ftyp",
  webm: (b) => starts(b, 0x1a, 0x45, 0xdf, 0xa3),
  mp3: (b) => ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  zip,
  docx: zip,
  xlsx: zip,
  pptx: zip,
  txt: (b) => !b.includes(0),
};

export const HEAD_BYTES = 1024;

export function contentMatchesName(name: string, head: Uint8Array) {
  const check = CHECKS[name.split(".").pop()?.toLowerCase() ?? ""];
  return !!check && head.length > 0 && check(head);
}

/** Para avisar antes de subir. La comprobación que cuenta se hace al descargar, en /api/archivo. */
export async function fileLooksRight(file: File) {
  return contentMatchesName(file.name, new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
}

/** Enlace de descarga comprobada de un archivo privado. */
export const fileHref = (bucket: string, path: string) => `/api/archivo?${new URLSearchParams({ b: bucket, p: path })}`;
