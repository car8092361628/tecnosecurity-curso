import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { REPORT_REASONS } from "@/lib/validaciones";
import { submitReport } from "./actions";

export const generateMetadata = pageMetadata("Denunciar", { robots: { index: false } });

const UUID = /^[0-9a-f-]{36}$/i;

export default async function ReportPage({ searchParams }: PageProps<"/denunciar">) {
  const { t } = await getT();
  const sp = await searchParams;
  const tipo = sp.tipo === "instructor" ? "instructor" : "curso";
  const id = typeof sp.id === "string" && UUID.test(sp.id) ? sp.id : null;
  if (!id) notFound();
  const { supabase, tenant } = await requireUser(`/denunciar?tipo=${tipo}&id=${id}`);

  let target: { label: string; tenantId: string; href: string } | null = null;
  if (tipo === "curso") {
    const { data } = await supabase.from("courses").select("title, slug, tenant_id").eq("id", id).maybeSingle<{ title: string; slug: string; tenant_id: string }>();
    if (data) target = { label: data.title, tenantId: data.tenant_id, href: `/cursos/${data.slug}` };
  } else {
    const { data } = await supabase
      .from("instructors")
      .select("display_name, slug")
      .eq("user_id", id)
      .eq("tenant_id", tenant.id)
      .maybeSingle<{ display_name: string; slug: string }>();
    if (data) target = { label: data.display_name, tenantId: tenant.id, href: `/instructores/${data.slug}` };
  }
  if (!target) notFound();

  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <Link href={target.href} className="text-sm text-brand-700 hover:underline">{t("← Volver")}</Link>
      <h1 className="mt-2 text-2xl font-bold">{tipo === "curso" ? t("Denunciar curso") : t("Denunciar instructor")}</h1>
      <p className="mt-1 text-slate-600">{target.label}</p>

      {sp.ok ? (
        <div className="card mt-6">
          <p className="font-semibold">{t("Gracias por avisarnos.")}</p>
          <p className="mt-1 text-sm text-slate-600">{t("El equipo de la plataforma revisará tu denuncia. Tu nombre no se comparte con quien denunciaste.")}</p>
        </div>
      ) : (
        <form action={submitReport} className="card mt-6 space-y-4">
          <input type="hidden" name="tipo" value={tipo} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="tenant" value={target.tenantId} />
          {typeof sp.error === "string" && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}
          <fieldset className="space-y-2">
            <legend className="label">{t("Motivo")}</legend>
            {REPORT_REASONS.map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input type="radio" name="reason" value={value} required /> {t(label)}
              </label>
            ))}
          </fieldset>
          <div>
            <label className="label" htmlFor="details">{t("Cuéntanos qué pasó (opcional)")}</label>
            <textarea className="input" id="details" name="details" rows={5} maxLength={2000} placeholder={t("Si es una copia, indica de dónde. Si es un cobro, la fecha.")} />
          </div>
          <button className="btn w-full">{t("Enviar denuncia")}</button>
          <p className="text-xs text-slate-500">{t("Las denuncias falsas pueden llevar a suspender tu cuenta.")}</p>
        </form>
      )}
    </div>
  );
}
