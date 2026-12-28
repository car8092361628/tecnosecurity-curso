import Link from "next/link";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { getTenant, identityLabel, tenantIdentity } from "@/lib/tenant";
import { MODALITY_LABEL, certificateStatus, formatDate, normalizeCode } from "@/lib/certificates";

export const metadata = { title: "Resultado de verificación", robots: { index: false } };

const STATUS_STYLE = {
  vigente: { box: "border-brand-500 bg-brand-50", text: "text-brand-700", label: "Certificado auténtico y vigente" },
  vencido: { box: "border-amber-400 bg-amber-50", text: "text-amber-800", label: "Certificado auténtico, pero vencido" },
  revocado: { box: "border-red-400 bg-red-50", text: "text-red-700", label: "Certificado revocado" },
} as const;

export default async function VerifyResult({ params }: PageProps<"/verificar/[code]">) {
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const code = normalizeCode(decodeURIComponent((await params).code));
  const supabase = await createClient();
  const tenant = await getTenant();
  const { data } = await supabase.rpc("verify_certificate", { p_code: code, p_tenant: tenant.id });
  const cert = Array.isArray(data) ? data[0] : null;

  if (!cert) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <div className="card border-red-300">
          <h1 className="text-2xl font-bold text-red-700">No encontramos este certificado</h1>
          <p className="mt-2 text-slate-600">El código <strong>{code}</strong> no existe en nuestros registros. Revisa que esté bien escrito.</p>
          <Link href="/verificar" className="btn mt-6">Intentar de nuevo</Link>
        </div>
      </div>
    );
  }

  const status = certificateStatus(cert);
  const identity = identityLabel(await tenantIdentity(tenant.id), true);
  const style = STATUS_STYLE[status];
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <div className={`rounded-2xl border-2 p-6 ${style.box}`}>
        <p className={`text-sm font-bold uppercase tracking-wide ${style.text}`}>{style.label}</p>
        <h1 className="mt-3 text-2xl font-bold">{cert.first_name} {cert.last_name}</h1>
        <p className="mt-1 text-lg">{cert.course_title}</p>
        <dl className="mt-6 grid grid-cols-2 gap-4 text-sm">
          <div><dt className="text-slate-500">Código</dt><dd className="font-semibold">{cert.code}</dd></div>
          <div><dt className="text-slate-500">Modalidad</dt><dd className="font-semibold">{MODALITY_LABEL[cert.modality] ?? cert.modality}</dd></div>
          <div><dt className="text-slate-500">Emitido</dt><dd className="font-semibold">{formatDate(cert.issued_at)}</dd></div>
          <div><dt className="text-slate-500">Vigente hasta</dt><dd className="font-semibold">{formatDate(cert.expires_at)}</dd></div>
          {cert.hours ? <div><dt className="text-slate-500">Intensidad</dt><dd className="font-semibold">{cert.hours} horas</dd></div> : null}
        </dl>
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">Emitido por {tenant.name}{identity ? ` (${identity})` : ""}. Certificado de educación informal.</p>
    </div>
  );
}
