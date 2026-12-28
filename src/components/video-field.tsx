"use client";

import { useState } from "react";
import { Upload } from "tus-js-client";
import { prepareVideoUpload } from "@/lib/video-actions";

const MAX_BYTES = 20 * 1024 * 1024 * 1024;

/** Campo de video de la lección: un enlace (YouTube, Vimeo, Zoom…) o un video protegido subido a Bunny Stream. */
export function VideoField({ courseId, area, defaultValue, uploads }: { courseId: string; area: string; defaultValue: string; uploads: boolean }) {
  const [value, setValue] = useState(defaultValue);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const isProtected = value.startsWith("bunny:");

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    if (!file.type.startsWith("video/")) return setError("Elige un archivo de video (MP4, MOV, MKV…).");
    if (file.size > MAX_BYTES) return setError("El video pesa más de 20 GB.");
    setProgress(0);
    const creds = await prepareVideoUpload(courseId, area, file.name.replace(/\.[^.]+$/, "")).catch(() => ({ error: "No se pudo preparar la subida." }) as const);
    if ("error" in creds || !creds.videoId) {
      setProgress(null);
      return setError(creds.error ?? "No se pudo preparar la subida.");
    }
    const upload = new Upload(file, {
      endpoint: "https://video.bunnycdn.com/tusupload",
      retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
      headers: {
        AuthorizationSignature: creds.signature,
        AuthorizationExpire: String(creds.expire),
        VideoId: creds.videoId,
        LibraryId: String(creds.libraryId),
      },
      metadata: { filetype: file.type, title: file.name },
      onProgress: (sent, total) => setProgress(Math.round((sent / total) * 100)),
      onError: () => {
        setProgress(null);
        setError("La subida falló. Revisa tu conexión e inténtalo otra vez.");
      },
      onSuccess: () => {
        setProgress(null);
        setValue(`bunny:${creds.videoId}`);
      },
    });
    upload.start();
  }

  return (
    <div className="space-y-2">
      <label className="label" htmlFor="video_url">Video de la lección o enlace de la clase en vivo</label>
      {isProtected ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span>🔒 Video protegido subido. Guarda la lección. Bunny tarda unos minutos en prepararlo.</span>
          <button type="button" className="underline" onClick={() => setValue("")}>Quitar</button>
          <input type="hidden" name="video_url" value={value} />
        </div>
      ) : (
        <input id="video_url" className="input" name="video_url" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://www.youtube.com/watch?v=... o sube un video protegido" />
      )}
      {uploads && !isProtected && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className={`btn-secondary cursor-pointer ${progress !== null ? "pointer-events-none opacity-60" : ""}`}>
            Subir video protegido
            <input type="file" accept="video/*" className="sr-only" onChange={onFile} disabled={progress !== null} />
          </label>
          {progress !== null ? <span role="status">Subiendo… {progress}% (no cierres esta página)</span> : <span className="text-slate-500">No se puede descargar ni compartir el enlace.</span>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
