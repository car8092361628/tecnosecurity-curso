import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { doneCount, getOnboarding, isComplete } from "@/lib/onboarding";

/** Aviso con el progreso de los primeros pasos. No muestra nada si ya está todo listo. */
export async function OnboardingBanner({ supabase, userId, kind, slug }: { supabase: SupabaseClient; userId: string; kind?: "company" | "instructor"; slug?: string }) {
  const tracks = (await getOnboarding(supabase, userId)).filter((t) => (!kind || t.kind === kind) && (!slug || t.slug === slug) && !isComplete(t));
  if (!tracks.length) return null;
  const done = tracks.reduce((n, t) => n + doneCount(t), 0);
  const total = tracks.reduce((n, t) => n + t.steps.length, 0);
  const next = tracks[0].steps.find((s) => !s.done);
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-600/30 bg-brand-50 p-4">
      <div>
        <p className="font-semibold">Primeros pasos: {done} de {total} listos</p>
        {next && <p className="text-sm text-slate-600">Siguiente: {next.title.toLowerCase()}.</p>}
      </div>
      <Link className="btn" href="/primeros-pasos">Continuar</Link>
    </div>
  );
}
