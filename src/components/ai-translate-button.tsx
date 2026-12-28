"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const PARALLEL = 3;

/** Pide la traducción por partes, muestra el avance y recarga la pantalla con los borradores. */
export function AiTranslateButton({ courseId, lang, langName, batches }: { courseId: string; lang: string; langName: string; batches: string[][] }) {
  const router = useRouter();
  const [total, setTotal] = useState(batches.length);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = done !== null;

  async function run() {
    setError(null);
    setDone(0);
    const queue = [...batches];
    let failure: string | null = null;
    let refused: string | null = null;
    setTotal(queue.length);
    const worker = async () => {
      while (queue.length && !failure) {
        const items = queue.shift()!;
        try {
          const res = await fetch("/api/traducciones", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, lang, items }) });
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          if (res.status === 422 && body?.error) {
            // La IA rechazó algo del grupo: se piden sus textos de uno en uno para no perder los demás.
            if (items.length > 1) {
              queue.push(...items.map((i) => [i]));
              setTotal((n) => n + items.length - 1);
            } else {
              refused = body.error;
              setDone((n) => (n ?? 0) + 1);
            }
          } else if (!res.ok || !body) failure = body?.error ?? "La traducción tardó demasiado. Vuelve a intentar: lo ya traducido queda guardado.";
          else setDone((n) => (n ?? 0) + 1);
        } catch {
          failure = "Se cortó la conexión. Vuelve a intentar: lo ya traducido queda guardado.";
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    setError(failure ?? refused);
    setDone(null);
    router.refresh();
  }

  return (
    <div>
      <button type="button" className="btn" onClick={run} disabled={running}>
        {running ? `Traduciendo… ${done} de ${total}` : `Traducir con IA al ${langName}`}
      </button>
      {running && <p className="mt-2 text-sm text-slate-500" role="status">Puede tardar unos minutos. No cierres esta página.</p>}
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
    </div>
  );
}
