"use client";

import { useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";

/** Paletas prediseñadas: el primer color va en botones y enlaces, el segundo completa el degradado. */
const PALETTES: { name: string; from: string; to: string }[] = [
  { name: "Azul y verde", from: "#0466b1", to: "#019a40" },
  { name: "Océano", from: "#0b4f8a", to: "#0e7490" },
  { name: "Corporativo", from: "#1e3a8a", to: "#4338ca" },
  { name: "Bosque", from: "#166534", to: "#0f766e" },
  { name: "Vino", from: "#9f1239", to: "#b91c1c" },
  { name: "Atardecer", from: "#c2410c", to: "#be123c" },
  { name: "Morado", from: "#6d28d9", to: "#a21caf" },
  { name: "Café", from: "#92400e", to: "#b45309" },
  { name: "Grafito", from: "#1f2937", to: "#475569" },
  { name: "Marino y oro", from: "#172554", to: "#a16207" },
  { name: "Ejecutivo", from: "#0f172a", to: "#334155" },
  { name: "Cobalto", from: "#1d4ed8", to: "#0369a1" },
  { name: "Petróleo", from: "#134e4a", to: "#0f766e" },
  { name: "Índigo", from: "#312e81", to: "#1e40af" },
  { name: "Burdeos", from: "#7f1d1d", to: "#991b1b" },
  { name: "Acero", from: "#0c4a6e", to: "#475569" },
  { name: "Ciberseguridad", from: "#0f172a", to: "#15803d" },
  { name: "Carbón y rojo", from: "#18181b", to: "#b91c1c" },
  { name: "Esmeralda", from: "#065f46", to: "#047857" },
  { name: "Ciruela", from: "#3b0764", to: "#6d28d9" },
  { name: "Salud", from: "#0f766e", to: "#0369a1" },
];

const HEX = /^#[0-9a-fA-F]{6}$/;

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Contraste del texto blanco sobre un color (1 a 21). */
const contrastWithWhite = (hex: string) => (HEX.test(hex) ? 1.05 / (luminance(hex) + 0.05) : 21);

/**
 * Logo, colores y vista previa en vivo de la marca. Deja los valores en campos del formulario
 * (logo_url, color_from y color_to) que guarda la acción del servidor.
 */
export function BrandingEditor({
  tenantId,
  name,
  logoUrl,
  colorFrom,
  colorTo,
  heroTitle,
}: {
  tenantId: string;
  name: string;
  logoUrl: string | null;
  colorFrom: string;
  colorTo: string;
  heroTitle: string;
}) {
  const [from, setFrom] = useState(colorFrom);
  const [to, setTo] = useState(colorTo);
  const [logo, setLogo] = useState(logoUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function onLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 1024 * 1024) return setError("El logo pesa más de 1 MB.");
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) return setError("Usa una imagen PNG, JPG, WebP o SVG.");
    setBusy(true);
    setError("");
    const ext = file.type === "image/svg+xml" ? "svg" : file.type.split("/")[1].replace("jpeg", "jpg");
    const path = `${tenantId}/logo-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const supabase = createBrowserSupabase();
    const { error: upErr } = await supabase.storage.from("tenant-logos").upload(path, file, { contentType: file.type, upsert: true });
    setBusy(false);
    if (upErr) return setError("No se pudo subir el logo. Intenta de nuevo.");
    setLogo(supabase.storage.from("tenant-logos").getPublicUrl(path).data.publicUrl);
  }

  const lowButtons = contrastWithWhite(from) < 4.5;
  const lowHero = Math.min(contrastWithWhite(from), contrastWithWhite(to)) < 3;

  return (
    <div className="grid gap-6 md:col-span-2 lg:grid-cols-2">
      <div className="space-y-5">
        <div>
          <p className="label">Logo</p>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-slate-200 bg-white">
              {logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logo} alt="" className="h-14 w-14 object-contain" />
              ) : (
                <span className="text-xs text-slate-400">Sin logo</span>
              )}
            </div>
            <label className="btn-secondary cursor-pointer text-sm">
              {busy ? "Subiendo…" : logo ? "Cambiar logo" : "Subir logo"}
              <input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={onLogo} disabled={busy} />
            </label>
            {logo && <button type="button" className="text-sm text-red-600 hover:underline" onClick={() => setLogo("")}>Quitar</button>}
          </div>
          <p className="mt-1 text-xs text-slate-500">PNG, JPG, WebP o SVG, máximo 1 MB. Mejor cuadrado y con fondo transparente. Se ve en el encabezado y en los certificados.</p>
          {error && <p className="mt-1 text-sm text-red-600">{error}</p>}
          <input type="hidden" name="logo_url" value={logo} />
        </div>

        <div>
          <p className="label">Paletas</p>
          <div className="grid grid-cols-3 gap-2">
            {PALETTES.map((p) => {
              const active = p.from.toLowerCase() === from.toLowerCase() && p.to.toLowerCase() === to.toLowerCase();
              return (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => { setFrom(p.from); setTo(p.to); }}
                  className={`rounded-lg border p-1 text-left text-xs ${active ? "border-slate-900 ring-2 ring-slate-900" : "border-slate-200 hover:border-slate-400"}`}
                  aria-pressed={active}
                >
                  <span className="block h-8 rounded" style={{ backgroundImage: `linear-gradient(120deg, ${p.from}, ${p.to})` }} />
                  <span className="mt-1 block px-1">{p.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap gap-4">
          <div>
            <label className="label" htmlFor="color_from">Color principal</label>
            <input id="color_from" className="h-10 w-20 cursor-pointer rounded border border-slate-300" type="color" name="color_from" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="color_to">Color secundario</label>
            <input id="color_to" className="h-10 w-20 cursor-pointer rounded border border-slate-300" type="color" name="color_to" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {(lowButtons || lowHero) && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            {lowButtons ? "El texto blanco de los botones se lee mal sobre el color principal. " : ""}
            {lowHero ? "El texto de la portada puede leerse mal sobre estos colores. " : ""}
            Prueba un tono más oscuro.
          </p>
        )}
      </div>

      <div>
        <p className="label">Vista previa</p>
        <div
          className="overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-sm"
          style={{ "--brand-from": from, "--brand-to": to } as React.CSSProperties}
        >
          <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
            {logo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="" className="h-8 w-8 object-contain" />
            )}
            <span className="text-brand-gradient font-extrabold">{name}</span>
            <span className="ml-auto text-xs text-slate-500">Cursos · Verificar</span>
          </div>
          <div className="bg-brand-gradient px-4 py-8 text-white">
            <p className="text-lg font-extrabold leading-snug">{heroTitle || `Cursos de ${name}`}</p>
            <p className="mt-1 text-sm text-white/85">Así verán tu sitio tus alumnos.</p>
          </div>
          <div className="flex items-center gap-3 p-4">
            <span className="btn pointer-events-none">Inscribirme</span>
            <span className="text-sm font-semibold text-brand-700">Ver temario</span>
          </div>
        </div>
      </div>
    </div>
  );
}
