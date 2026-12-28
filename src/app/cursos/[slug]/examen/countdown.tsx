"use client";

import { useT } from "@/components/i18n-provider";
import { useEffect, useRef, useState } from "react";

/** Muestra el tiempo restante y entrega el examen automáticamente cuando llega a cero. */
export function Countdown({ deadline, formId }: { deadline: string; formId: string }) {
  const { t } = useT();
  const end = new Date(deadline).getTime();
  const [left, setLeft] = useState(() => Math.max(0, end - Date.now()));
  const sent = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => {
      const ms = Math.max(0, end - Date.now());
      setLeft(ms);
      if (ms === 0 && !sent.current) {
        sent.current = true;
        clearInterval(timer);
        (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [end, formId]);

  const total = Math.ceil(left / 1000);
  const min = Math.floor(total / 60);
  const sec = String(total % 60).padStart(2, "0");
  const urgent = total <= 60;
  return (
    <div
      role="timer"
      aria-live={urgent ? "assertive" : "off"}
      className={`sticky top-2 z-10 ml-auto w-fit rounded-full px-4 py-2 text-sm font-bold shadow ${urgent ? "bg-red-600 text-white" : "bg-white text-slate-800"}`}
    >
      {t("Tiempo restante: {time}", { time: `${min}:${sec}` })}
    </div>
  );
}
