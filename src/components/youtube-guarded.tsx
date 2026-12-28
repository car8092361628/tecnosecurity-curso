"use client";

import { useT } from "@/components/i18n-provider";
import { useCallback, useEffect, useRef, useState } from "react";
import { lessonYouTubeId } from "@/lib/video-access";

/* Tipos mínimos de la API de YouTube (https://developers.google.com/youtube/iframe_api_reference). */
type YTPlayer = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  setPlaybackRate(r: number): void;
  destroy(): void;
};
type YTNamespace = { Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer };
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;
function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT!);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(s);
  });
  return apiPromise;
}

const SPOTS = [
  { top: "8%", left: "6%" },
  { top: "14%", left: "58%" },
  { top: "45%", left: "30%" },
  { top: "62%", left: "8%" },
  { top: "58%", left: "55%" },
];
const RATES = [1, 1.25, 1.5, 2];

/** El servidor entrega el ID codificado; aquí se decodifica (no es cifrado, solo evita que se lea a simple vista). */
function decodeVideoRef(ref: string | null): string | null {
  if (!ref) return null;
  try {
    const raw = atob(ref);
    return raw.slice(4).split("").reverse().join("") || null;
  } catch {
    return null;
  }
}
/** Cambia una letra del ID para que el enlace copiado no funcione. */
function scramble(id: string) {
  const i = Math.floor(id.length / 2);
  return `${id.slice(0, i)}${id[i] === "x" ? "q" : "x"}${id.slice(i + 1)}Z`;
}
/**
 * Detecta el inspector acoplado a la ventana (al lado o abajo). Usa la proporción del ancho para descontar
 * el zoom del navegador. Es una estimación: no detecta el inspector en ventana aparte.
 */
function devtoolsOpen() {
  if (typeof window === "undefined" || window.matchMedia("(pointer: coarse)").matches || document.fullscreenElement) return false;
  const { outerWidth, outerHeight, innerWidth, innerHeight } = window;
  if (!innerWidth || !innerHeight || !outerWidth || !outerHeight) return false;
  const ratio = outerWidth / innerWidth;
  const extra = outerHeight - innerHeight * ratio;
  return extra < -120 || extra > 260;
}
const fmt = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

/**
 * Reproductor de YouTube "dificultado": el ID llega solo tras comprobar el acceso, una capa encima del video
 * impide hacer clic en el título o en "Ver en YouTube", los controles son propios, no hay clic derecho
 * y una marca de agua con el correo del alumno cambia de lugar.
 * No es protección total: alguien con conocimientos técnicos aún puede encontrar el video.
 */
export function YouTubeGuarded({ lessonId, title, watermark }: { lessonId: string; title: string; watermark: string }) {
  const { t } = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "denied">("loading");
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [spot, setSpot] = useState(0);

  const idRef = useRef<string | null>(null);
  const resumeAt = useRef(0);
  const [inspecting, setInspecting] = useState(false);

  /** Crea el reproductor (o lo vuelve a crear donde se quedó). */
  const mount = useCallback(async () => {
    const id = idRef.current;
    if (!id || !hostRef.current) return;
    const YT = await loadApi();
    if (!hostRef.current) return;
    // YouTube reemplaza este elemento por su iframe; se crea fuera de React para no chocar con él.
    const el = document.createElement("div");
    hostRef.current.replaceChildren(el);
    playerRef.current = new YT.Player(el, {
      host: "https://www.youtube-nocookie.com",
      videoId: id,
      width: "100%",
      height: "100%",
      playerVars: { controls: 0, disablekb: 1, fs: 0, rel: 0, iv_load_policy: 3, playsinline: 1, modestbranding: 1, origin: window.location.origin, start: Math.floor(resumeAt.current) },
      events: {
        onReady: () => {
          setDuration(playerRef.current?.getDuration() ?? 0);
          setState("ready");
        },
        onStateChange: (e: { data: number }) => setPlaying(e.data === 1),
      },
    });
  }, []);

  /** Quita el iframe de la página: así no aparece en el inspector del navegador. */
  const unmount = useCallback(() => {
    const p = playerRef.current;
    if (p) {
      try {
        resumeAt.current = p.getCurrentTime();
      } catch {}
      p.destroy();
    }
    playerRef.current = null;
    hostRef.current?.replaceChildren();
    setPlaying(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const encoded = await lessonYouTubeId(lessonId).catch(() => null);
      if (cancelled) return;
      const id = decodeVideoRef(encoded);
      if (!id) return setState("denied");
      idRef.current = id;
      if (!devtoolsOpen()) await mount();
      else setInspecting(true);
    })();
    return () => {
      cancelled = true;
      unmount();
    };
  }, [lessonId, mount, unmount]);

  // Si se abren las herramientas de desarrollador, el video se quita y vuelve cuando se cierran.
  useEffect(() => {
    const check = setInterval(() => {
      const open = devtoolsOpen();
      setInspecting((was) => {
        if (open && !was) unmount();
        if (!open && was && idRef.current) void mount();
        return open;
      });
    }, 1000);
    return () => clearInterval(check);
  }, [mount, unmount]);

  // Al copiar algo que contenga el ID, se copia alterado y no sirve.
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const id = idRef.current;
      const text = window.getSelection()?.toString() ?? "";
      if (!id || !e.clipboardData) return;
      if (text.includes(id) || /youtu/i.test(text)) {
        e.preventDefault();
        e.clipboardData.setData("text/plain", text.split(id).join(scramble(id)).replace(/youtu/gi, "y0utu"));
      }
    };
    // Atajos comunes del inspector y de "ver código fuente".
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.key === "F12" || ((e.ctrlKey || e.metaKey) && (k === "u" || k === "s")) || ((e.ctrlKey || e.metaKey) && e.shiftKey && ["i", "j", "c"].includes(k)) || (e.metaKey && e.altKey && ["i", "j", "c", "u"].includes(k))) {
        e.preventDefault();
      }
    };
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  useEffect(() => {
    const tick = setInterval(() => {
      const p = playerRef.current;
      if (p && state === "ready") {
        setTime(p.getCurrentTime());
        if (!duration) setDuration(p.getDuration());
      }
    }, 500);
    const move = setInterval(() => setSpot((s) => (s + 1) % SPOTS.length), 20000);
    return () => {
      clearInterval(tick);
      clearInterval(move);
    };
  }, [state, duration]);

  const toggle = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (p.getPlayerState() === 1) p.pauseVideo();
    else p.playVideo();
  }, []);
  const seek = (s: number) => {
    playerRef.current?.seekTo(s, true);
    setTime(s);
  };
  const toggleMute = () => {
    const p = playerRef.current;
    if (!p) return;
    if (p.isMuted()) p.unMute();
    else p.mute();
    setMuted(!muted);
  };
  const nextRate = () => {
    const r = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    playerRef.current?.setPlaybackRate(r);
    setRate(r);
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void boxRef.current?.requestFullscreen();
  };

  if (state === "denied") {
    return <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t("No se pudo cargar el video de esta lección.")}</p>;
  }

  return (
    <div
      ref={boxRef}
      className="group relative mt-4 aspect-video select-none overflow-hidden rounded-2xl bg-black"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div ref={hostRef} title={title} className="pointer-events-none absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
      {/* Capa que recibe los clics: el alumno no llega a los enlaces de YouTube. */}
      <button type="button" aria-label={playing ? t("Pausar") : t("Reproducir")} className="absolute inset-0 h-full w-full cursor-pointer bg-transparent" onClick={toggle} onDoubleClick={fullscreen} />
      {inspecting && (
        <span className="absolute inset-0 grid place-items-center bg-black px-6 text-center text-sm text-white/80">{t("Cierra las herramientas de desarrollador del navegador para seguir viendo el video.")}</span>
      )}
      {state === "loading" && !inspecting && <span className="absolute inset-0 grid place-items-center text-sm text-white/70">{t("Cargando video…")}</span>}
      {state === "ready" && !playing && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-black/60 text-3xl text-white">▶</span>
        </span>
      )}
      <span aria-hidden="true" className="pointer-events-none absolute rounded bg-black/20 px-2 py-1 text-xs font-medium text-white/60 transition-all duration-1000" style={SPOTS[spot]}>
        {watermark}
      </span>
      {state === "ready" && (
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-6 text-sm text-white opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
          <button type="button" onClick={toggle} aria-label={playing ? t("Pausar") : t("Reproducir")} className="w-6 text-lg">{playing ? "❚❚" : "▶"}</button>
          <span className="tabular-nums">{fmt(time)}</span>
          <input
            type="range"
            aria-label={t("Avance del video")}
            min={0}
            max={Math.max(1, duration)}
            step={1}
            value={Math.min(time, duration || time)}
            onChange={(e) => seek(Number(e.target.value))}
            className="flex-1 accent-white"
          />
          <span className="tabular-nums">{fmt(duration)}</span>
          <button type="button" onClick={nextRate} aria-label={t("Velocidad")} className="w-10 text-xs font-semibold">{rate}x</button>
          <button type="button" onClick={toggleMute} aria-label={muted ? t("Activar sonido") : t("Silenciar")}>{muted ? "🔇" : "🔊"}</button>
          <button type="button" onClick={fullscreen} aria-label={t("Pantalla completa")}>⛶</button>
        </div>
      )}
    </div>
  );
}
