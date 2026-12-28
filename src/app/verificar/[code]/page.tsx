import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { certificateIssuer, getTenant, identityLabel } from "@/lib/tenant";
import { MODALITY_LABEL, certificateStatus, formatDate, normalizeCode } from "@/lib/certificates";

export const generateMetadata = pageMetadata("Resultado de verificación", { robots: { index: false } });

const STATUS_STYLE = {
  vigente: { box: "border-brand-500 bg-brand-50", text: "text-brand-700", label: "Certificado auténtico y vigente" },
  vencido: { box: "border-amber-400 bg-amber-50", text: "text-amber-800", label: "Certificado auténtico, pero vencido" },
  revocado: { box: "border-red-400 bg-red-50", text: "text-red-700", label: "Certificado revocado" },
} as const;

export default async function VerifyResult({ params }: PageProps<"/verificar/[code]">) {
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const { lang, t, tr } = await getT();
  const code = normalizeCode(decodeURIComponent((await params).code));
  const supabase = await createClient();
  const tenant = await getTenant();
  const { data } = await supabase.rpc("verify_certificate", { p_code: code, p_tenant: tenant.id });
  const cert = Array.isArray(data) ? data[0] : null;

  if (!cert) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <div className="card border-red-300">
          <h1 className="text-2xl font-bold text-red-700">{t("No encontramos este certificado")}</h1>
          <p className="mt-2 text-slate-600">{t("El código {code} no existe en nuestros registros. Revisa que esté bien escrito.", { code })}</p>
          <Link href="/verificar" className="btn mt-6">{t("Intentar de nuevo")}</Link>
        </div>
      </div>
    );
  }

  const status = certificateStatus(cert);
  const identity = identityLabel(await certificateIssuer(tenant.id, cert.code), true);
  const style = STATUS_STYLE[status];
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <div className={`rounded-2xl border-2 p-6 ${style.box}`}>
        <p className={`text-sm font-bold uppercase tracking-wide ${style.text}`}>{t(style.label)}</p>
        <h1 className="mt-3 text-2xl font-bold">{cert.first_name} {cert.last_name}</h1>
        <p className="mt-1 text-lg">{cert.course_title}</p>
        <dl className="mt-6 grid grid-cols-2 gap-4 text-sm">
          <div><dt className="text-slate-500">{t("Código")}</dt><dd className="font-semibold">{cert.code}</dd></div>
          <div><dt className="text-slate-500">{t("Modalidad")}</dt><dd className="font-semibold">{tr(MODALITY_LABEL[cert.modality] ?? cert.modality)}</dd></div>
          <div><dt className="text-slate-500">{t("Emitido")}</dt><dd className="font-semibold">{formatDate(cert.issued_at, lang)}</dd></div>
          <div><dt className="text-slate-500">{t("Vigente hasta")}</dt><dd className="font-semibold">{formatDate(cert.expires_at, lang)}</dd></div>
          {cert.hours ? <div><dt className="text-slate-500">{t("Intensidad")}</dt><dd className="font-semibold">{t("{n} horas", { n: cert.hours })}</dd></div> : null}
        </dl>
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">{t("Emitido por {name}. Certificado de educación informal.", { name: identity ? `${tenant.name} (${identity})` : tenant.name })}</p>
    </div>
  );
}
