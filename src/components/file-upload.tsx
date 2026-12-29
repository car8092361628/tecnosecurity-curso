"use client";

import { useT } from "@/components/i18n-provider";
import { useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { fileLooksRight } from "@/lib/file-check";

const MAX_BYTES = 50 * 1024 * 1024;
const ACCEPT = ".mp4,.webm,.mp3,.pdf,.zip,.png,.jpg,.jpeg,.webp,.txt,.docx,.xlsx,.pptx";

/**
 * Sube un archivo directo a Supabase Storage y deja la ruta en campos ocultos del formulario.
 * Por defecto va a los archivos del curso; las entregas de tareas usan su propio bucket y carpeta.
 */
export function FileUpload({
  courseId,
  currentPath,
  currentName,
  bucket = "course-files",
  folder = courseId,
  hint = "Video MP4, PDF, ZIP, imágenes u Office. Máximo 50 MB. Guarda la lección después de subirlo.",
}: {
  courseId: string;
  currentPath: string | null;
  currentName: string | null;
  bucket?: string;
  folder?: string;
  hint?: string;
}) {
  const { t } = useT();
  const [path, setPath] = useState(currentPath ?? "");
  const [name, setName] = useState(currentName ?? "");
  const [status, setStatus] = useState<"idle" | "uploading" | "error">("idle");
  const [error, setError] = useState("");

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setStatus("error");
      setError(t("El archivo pesa más de 50 MB. Para videos largos usa un enlace de YouTube o Vimeo."));
      return;
    }
    if (!(await fileLooksRight(file))) {
      setStatus("error");
      setError(t("Ese tipo de archivo no está permitido."));
      return;
    }
    setStatus("uploading");
    setError("");
    const safe = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "archivo";
    const newPath = `${folder}/${crypto.randomUUID()}/${safe}`;
    const { error: upErr } = await createBrowserSupabase().storage.from(bucket).upload(newPath, file, { contentType: file.type || undefined });
    if (upErr) {
      setStatus("error");
      setError(/mime|type/i.test(upErr.message) ? t("Ese tipo de archivo no está permitido.") : t("No se pudo subir el archivo. Intenta de nuevo."));
      return;
    }
    setPath(newPath);
    setName(file.name.slice(0, 200));
    setStatus("idle");
  }

  return (
    <div>
      <input type="hidden" name="file_path" value={path} />
      <input type="hidden" name="file_name" value={name} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="btn-secondary cursor-pointer">
          {status === "uploading" ? t("Subiendo…") : path ? t("Cambiar archivo") : t("Subir archivo")}
          <input type="file" accept={ACCEPT} className="sr-only" onChange={onChange} disabled={status === "uploading"} />
        </label>
        {path && <span className="text-slate-600">📎 {name}</span>}
        {path && (
          <button type="button" className="text-red-600 hover:underline" onClick={() => { setPath(""); setName(""); }}>
            {t("Quitar")}
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
      {status === "error" && <p className="mt-1 text-sm text-red-600">{error}</p>}
    </div>
  );
}
