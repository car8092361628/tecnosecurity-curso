"use client";

import { useT } from "@/components/i18n-provider";
import { DATE_LOCALE } from "@/i18n/config";
import { useEffect, useState } from "react";

const pad = (n: number) => String(n).padStart(2, "0");
function offsetString(d: Date) {
  const m = -d.getTimezoneOffset();
  return `${m >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`;
}

/** Campo de fecha y hora en la hora local de quien edita; envía también su zona horaria. */
export function LocalDateTimeInput({ name, value }: { name: string; value: string | null }) {
  const [local, setLocal] = useState("");
  const [offset, setOffset] = useState("Z");
  useEffect(() => {
    const d = value ? new Date(value) : new Date();
    // Se calcula en el navegador para usar su zona horaria.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOffset(offsetString(d));
    if (value) setLocal(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
  }, [value]);
  return (
    <>
      <input className="input" type="datetime-local" name={name} value={local} onChange={(e) => setLocal(e.target.value)} />
      <input type="hidden" name="tz_offset" value={offset} />
    </>
  );
}

/** Muestra una fecha en la hora local de quien la ve. */
export function LocalTime({ value, short = false }: { value: string; short?: boolean }) {
  const { lang } = useT();
  const [text, setText] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setText(new Date(value).toLocaleString(DATE_LOCALE[lang], { dateStyle: short ? "medium" : "full", timeStyle: "short" }));
  }, [value, short, lang]);
  return <time dateTime={value}>{text || new Date(value).toISOString().slice(0, 16).replace("T", " ") + " UTC"}</time>;
}
