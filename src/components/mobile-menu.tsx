"use client";

import { useT } from "@/components/i18n-provider";
import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/** Menú desplegable para celulares. Se cierra solo al cambiar de página. */
export function MobileMenu({ children }: { children: ReactNode }) {
  const { t } = useT();
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);
  return (
    <details ref={ref} className="group relative md:hidden">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="text-lg leading-none">☰</span>
        <span>{t("Menú")}</span>
      </summary>
      <nav className="absolute right-0 z-50 mt-2 flex w-56 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 text-sm shadow-lg [&_a]:rounded-lg [&_a]:px-3 [&_a]:py-2 [&_a:hover]:bg-slate-50 [&_button]:w-full [&_button]:text-left">
        {children}
      </nav>
    </details>
  );
}
