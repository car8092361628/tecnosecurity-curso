"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { fileLooksRight } from "@/lib/file-check";
import { addApplicationFile } from "@/app/registro/actions";
import { BUCKET, type FileKind } from "@/lib/registro";

const DOC_MAX = 5 * 1024 * 1024;
const VIDEO_MAX = 50 * 1024 * 1024;

/** Sube un documento de la solicitud al bucket privado y lo registra. */
export function ApplicationFileUpload({ applicationId, kind }: { applicationId: string; kind: FileKind }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isVideo = kind === "sample_lesson";

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > (isVideo ? VIDEO_MAX : DOC_MAX)) {
      setError(isVideo ? "El video pesa más de 50 MB." : "El archivo pesa más de 5 MB.");
      return;
    }
    if (!(await fileLooksRight(file))) {
      setError("El contenido del archivo no corresponde a su tipo. Prueba con otro.");
      return;
    }
    setBusy(true);
    setError("");
    const safe = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "archivo";
    const path = `${applicationId}/${crypto.randomUUID()}/${safe}`;
    const { error: upErr } = await createBrowserSupabase().storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (upErr) {
      setBusy(false);
      setError(/mime|type/i.test(upErr.message) ? "Ese tipo de archivo no está permitido." : "No se pudo subir el archivo. Intenta de nuevo.");
      return;
    }
    const res = await addApplicationFile(applicationId, kind, path, file.name);
    setBusy(false);
    if (res.error) setError(res.error);
    else router.refresh();
  }

  return (
    <div>
      <label className="btn-secondary cursor-pointer text-sm">
        {busy ? "Subiendo…" : "Subir archivo"}
        <input
          type="file"
          className="sr-only"
          accept={isVideo ? "video/mp4,video/webm" : "application/pdf,image/png,image/jpeg,image/webp"}
          onChange={onChange}
          disabled={busy}
        />
      </label>
      {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
