"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { fileLooksRight } from "@/lib/file-check";
import { attachAcademicDocument } from "@/app/mi-cuenta/formacion/actions";
import { ACADEMIC_BUCKET } from "@/lib/academico";

/** Sube el documento de respaldo de un título, certificación o experiencia (máximo 5 MB). */
export function AcademicDocUpload({ userId, recordId, hasDocument }: { userId: string; recordId: string; hasDocument: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return setError("El archivo pesa más de 5 MB.");
    if (!(await fileLooksRight(file))) return setError("El archivo no es un PDF o una imagen válida.");
    setBusy(true);
    setError("");
    const safe = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "documento";
    const path = `${userId}/${crypto.randomUUID()}/${safe}`;
    const { error: upErr } = await createBrowserSupabase().storage.from(ACADEMIC_BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (upErr) {
      setBusy(false);
      return setError(/mime|type/i.test(upErr.message) ? "Solo PDF o imagen." : "No se pudo subir. Intenta de nuevo.");
    }
    const res = await attachAcademicDocument(recordId, path, file.name);
    setBusy(false);
    if (res.error) setError(res.error);
    else router.refresh();
  }

  return (
    <span>
      <label className="cursor-pointer text-sm font-semibold text-brand-700 hover:underline">
        {busy ? "Subiendo…" : hasDocument ? "Cambiar documento" : "Adjuntar documento"}
        <input type="file" className="sr-only" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={onChange} disabled={busy} />
      </label>
      {error && <span className="ml-2 text-sm text-red-600">{error}</span>}
    </span>
  );
}
