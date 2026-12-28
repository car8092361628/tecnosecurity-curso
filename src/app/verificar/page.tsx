import { getT, pageMetadata } from "@/i18n/server";
import { redirect } from "next/navigation";
import { getTenant } from "@/lib/tenant";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const generateMetadata = pageMetadata("Verificar certificado");

async function go(formData: FormData) {
  "use server";
  const code = String(formData.get("code") ?? "").trim().toUpperCase();
  if (code) redirect(`/verificar/${encodeURIComponent(code)}`);
}

async function download(formData: FormData) {
  "use server";
  const code = String(formData.get("code") ?? "").trim().toUpperCase();
  const apellido = String(formData.get("apellido") ?? "").trim();
  if (code && apellido) redirect(`/api/certificados/${encodeURIComponent(code)}/pdf?apellido=${encodeURIComponent(apellido)}`);
}

export default async function VerifyPage() {
  const { t } = await getT();
  const prefix = isSupabaseConfigured() ? (await getTenant()).cert_prefix : "TS";
  const sample = `${prefix}-XXXX-XXXX`;
  return (
    <div className="mx-auto grid max-w-4xl gap-6 px-4 py-16 md:grid-cols-2">
      <div className="card">
        <h1 className="text-2xl font-bold">{t("Verificar un certificado")}</h1>
        <p className="mt-2 text-sm text-slate-600">{t("Escribe el código que aparece en el certificado (por ejemplo {code}) o escanea su QR.", { code: `${prefix}-ABCD-1234` })}</p>
        <form action={go} className="mt-6 space-y-4">
          <div><label className="label" htmlFor="code">{t("Código")}</label><input className="input uppercase" id="code" name="code" placeholder={sample} required /></div>
          <button className="btn w-full">{t("Verificar")}</button>
        </form>
      </div>
      <div className="card">
        <h2 className="text-2xl font-bold">{t("Descargar mi certificado")}</h2>
        <p className="mt-2 text-sm text-slate-600">{t("Con tu código y tu primer apellido descargas el PDF cuando quieras.")}</p>
        <form action={download} className="mt-6 space-y-4">
          <div><label className="label" htmlFor="dcode">{t("Código")}</label><input className="input uppercase" id="dcode" name="code" placeholder={sample} required /></div>
          <div><label className="label" htmlFor="apellido">{t("Primer apellido")}</label><input className="input" id="apellido" name="apellido" required /></div>
          <button className="btn w-full">{t("Descargar PDF")}</button>
        </form>
      </div>
    </div>
  );
}
