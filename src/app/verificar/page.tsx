import { redirect } from "next/navigation";
import { getTenant } from "@/lib/tenant";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const metadata = { title: "Verificar certificado" };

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
  const prefix = isSupabaseConfigured() ? (await getTenant()).cert_prefix : "TS";
  const sample = `${prefix}-XXXX-XXXX`;
  return (
    <div className="mx-auto grid max-w-4xl gap-6 px-4 py-16 md:grid-cols-2">
      <div className="card">
        <h1 className="text-2xl font-bold">Verificar un certificado</h1>
        <p className="mt-2 text-sm text-slate-600">Escribe el código que aparece en el certificado (por ejemplo {prefix}-ABCD-1234) o escanea su QR.</p>
        <form action={go} className="mt-6 space-y-4">
          <div><label className="label" htmlFor="code">Código</label><input className="input uppercase" id="code" name="code" placeholder={sample} required /></div>
          <button className="btn w-full">Verificar</button>
        </form>
      </div>
      <div className="card">
        <h2 className="text-2xl font-bold">Descargar mi certificado</h2>
        <p className="mt-2 text-sm text-slate-600">Con tu código y tu primer apellido descargas el PDF cuando quieras.</p>
        <form action={download} className="mt-6 space-y-4">
          <div><label className="label" htmlFor="dcode">Código</label><input className="input uppercase" id="dcode" name="code" placeholder={sample} required /></div>
          <div><label className="label" htmlFor="apellido">Primer apellido</label><input className="input" id="apellido" name="apellido" required /></div>
          <button className="btn w-full">Descargar PDF</button>
        </form>
      </div>
    </div>
  );
}
