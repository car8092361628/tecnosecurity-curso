import { getT } from "@/i18n/server";
import type { MessageKey } from "@/i18n/packs/en";
import Link from "next/link";
import { Stars } from "@/components/stars";
import { formatPrice } from "@/lib/paypal";

export type CourseCardData = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  image_url: string | null;
  level?: string;
  estimated_hours?: number | null;
  instructor?: string | null;
  rating_avg?: number | null;
  rating_count?: number;
  students?: number;
  price_cents?: number;
};

const LEVEL: Record<string, MessageKey> = { principiante: "Principiante", intermedio: "Intermedio", avanzado: "Avanzado", todos: "Todos los niveles" };

export async function CourseCard({ c }: { c: CourseCardData }) {
  const { lang, t } = await getT();
  return (
    <Link href={`/cursos/${c.slug}`} className="card group flex flex-col overflow-hidden p-0 transition hover:shadow-md">
      <div className="aspect-video bg-brand-gradient">
        {c.image_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.image_url} alt="" className="h-full w-full object-cover" />
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-lg font-bold leading-snug group-hover:text-brand-700">{c.title}</h3>
        {c.instructor && <p className="mt-1 text-xs text-slate-500">{c.instructor}</p>}
        <p className="mt-2 line-clamp-2 text-sm text-slate-600">{c.summary}</p>
        <div className="mt-auto pt-3">
          {!!c.rating_count && <Stars value={Number(c.rating_avg)} count={c.rating_count} />}
          {c.price_cents !== undefined && <p className="mt-1 font-bold">{formatPrice(c.price_cents, "USD", lang)}</p>}
          <p className="mt-1 text-xs text-slate-500">
            {[c.level ? t(LEVEL[c.level] ?? "Todos los niveles") : null, c.estimated_hours ? `${c.estimated_hours} h` : null, c.students ? t(c.students === 1 ? "{n} alumno" : "{n} alumnos", { n: c.students }) : null].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
    </Link>
  );
}
