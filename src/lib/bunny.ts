import { createHash } from "node:crypto";

/**
 * Bunny Stream: videos protegidos. La plataforma guarda en lessons.video_url el valor "bunny:<id del video>"
 * y firma un enlace que caduca cada vez que un alumno con acceso abre la lección.
 *
 * Variables (solo servidor):
 * - BUNNY_STREAM_LIBRARY_ID: número de la biblioteca de videos.
 * - BUNNY_STREAM_API_KEY: clave de la biblioteca (página API), para crear videos y firmar subidas.
 * - BUNNY_STREAM_TOKEN_KEY: clave de "Embed view token authentication" (página Security).
 */
const BUNNY_REF = /^bunny:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const env = () => ({
  library: process.env.BUNNY_STREAM_LIBRARY_ID?.trim() ?? "",
  apiKey: process.env.BUNNY_STREAM_API_KEY?.trim() ?? "",
  tokenKey: process.env.BUNNY_STREAM_TOKEN_KEY?.trim() ?? "",
});

/** Se pueden subir videos (crear y firmar la subida). */
export const bunnyUploadsConfigured = () => !!(env().library && env().apiKey);

/** Devuelve el id del video si el valor guardado es de Bunny Stream. */
export function bunnyVideoId(value: string | null | undefined): string | null {
  return value ? BUNNY_REF.exec(value.trim())?.[1]?.toLowerCase() ?? null : null;
}

/** Enlace del reproductor firmado, válido por `ttlSeconds`. Null si falta la configuración. */
export function signedBunnyEmbed(videoId: string, ttlSeconds = 60 * 60): string | null {
  const { library, tokenKey } = env();
  if (!library || !tokenKey) return null;
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const query = new URLSearchParams({ token: sha256(`${tokenKey}${videoId}${expires}`), expires: String(expires), preload: "false" });
  return `https://player.mediadelivery.net/embed/${library}/${videoId}?${query}`;
}

/** Crea el video vacío en la biblioteca y devuelve los datos para que el navegador lo suba directo (TUS). */
export async function createBunnyUpload(title: string) {
  const { library, apiKey } = env();
  if (!library || !apiKey) return { error: "Falta configurar Bunny Stream (BUNNY_STREAM_LIBRARY_ID y BUNNY_STREAM_API_KEY)." } as const;
  const res = await fetch(`https://video.bunnycdn.com/library/${encodeURIComponent(library)}/videos`, {
    method: "POST",
    headers: { AccessKey: apiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ title: title.slice(0, 200) || "Lección" }),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as { guid?: string } | null;
  if (!res.ok || !data?.guid) return { error: "Bunny Stream no aceptó la subida. Revisa las claves de la biblioteca." } as const;
  const expire = Math.floor(Date.now() / 1000) + 6 * 60 * 60;
  return {
    videoId: data.guid,
    libraryId: library,
    expire,
    signature: sha256(`${library}${apiKey}${expire}${data.guid}`),
  } as const;
}
