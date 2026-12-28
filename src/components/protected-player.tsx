"use client";

import { useEffect, useState } from "react";

const SPOTS = [
  { top: "8%", left: "6%" },
  { top: "12%", left: "58%" },
  { top: "45%", left: "30%" },
  { top: "70%", left: "8%" },
  { top: "66%", left: "55%" },
];

/** Reproductor de Bunny con marca de agua del alumno que cambia de lugar, para desanimar grabaciones. */
export function ProtectedPlayer({ src, title, watermark }: { src: string; title: string; watermark: string }) {
  const [spot, setSpot] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSpot((s) => (s + 1) % SPOTS.length), 20000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="relative mt-4 aspect-video overflow-hidden rounded-2xl bg-black" onContextMenu={(e) => e.preventDefault()}>
      <iframe
        src={src}
        title={title}
        className="h-full w-full border-0"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute select-none rounded bg-black/20 px-2 py-1 text-xs font-medium text-white/60 transition-all duration-1000"
        style={SPOTS[spot]}
      >
        {watermark}
      </span>
    </div>
  );
}
