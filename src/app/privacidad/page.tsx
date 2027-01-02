import { getT } from "@/i18n/server";
import Link from "next/link";
import { RETENTION } from "@/lib/retencion";
import { getTenant } from "@/lib/tenant";
import { ownBackend } from "@/lib/supabase/browser";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const metadata = { title: "Política de privacidad" };

export default async function PrivacyPage() {
  const { lang, t } = await getT();
  const name = isSupabaseConfigured() ? (await getTenant()).name : "TecnoSecurity";
  return (
    <article lang="es" className="mx-auto max-w-3xl space-y-4 px-4 py-16 text-slate-700 [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-slate-900">
      {lang !== "es" && <p lang={lang} className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{t("Este documento está disponible solo en español.")}</p>}
      <h1 className="text-3xl font-bold text-slate-900">Política de privacidad</h1>
      <p className="text-sm text-slate-500">Última actualización: {ownBackend ? "2 de enero de 2027" : "29 de diciembre de 2026"}</p>
      <p>En {name} cuidamos los datos de quienes usan esta plataforma de cursos. Aquí explicamos qué datos guardamos, para qué y qué puedes hacer con ellos.</p>

      <h2>Qué datos guardamos</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>Tu nombre, apellidos y correo, cuando creas una cuenta con tu correo, con Google o con Apple.</li>
        <li>Tu avance en los cursos, tus respuestas a exámenes y tareas, y los certificados que obtienes.</li>
        <li>Si eres instructor o empresa, los datos y documentos de tu solicitud para poder verificarla.</li>
        <li>Los datos de tus compras (curso, monto y fecha). Los pagos los procesa PayPal: no guardamos los datos de tu tarjeta. Si pagas por transferencia, guardamos el número de referencia, y lo que nos escribas por WhatsApp se rige también por las condiciones de WhatsApp.</li>
        <li>Datos técnicos básicos, como las páginas visitadas y los errores, para mantener el sitio funcionando.</li>
      </ul>

      <h2>Para qué los usamos</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>Darte acceso a tus cursos y emitir tus certificados.</li>
        <li>Permitir que cualquiera compruebe un certificado con su código o QR (se muestra tu nombre, el curso y la fecha).</li>
        <li>Si tomas un curso a través de una empresa, esa empresa ve tu nombre, tu correo y tu avance.</li>
        <li>Enviarte correos necesarios de la cuenta, como confirmar tu correo o recuperar tu contraseña.</li>
      </ul>

      <h2>Inicio de sesión con Google o Apple</h2>
      <p>Si entras con Google o Apple, solo recibimos tu nombre y tu correo. No accedemos a tus contactos, archivos ni a otros datos de esas cuentas.</p>

      <h2>Con quién los compartimos</h2>
      <p>No vendemos tus datos. Usamos proveedores que nos ayudan a operar el servicio: {ownBackend ? "Cloudflare (alojamiento, base de datos, cuentas y archivos)" : "Supabase (base de datos y cuentas), Vercel (alojamiento)"}, PayPal (pagos) y un servicio de envío de correo. Cada uno trata los datos solo para prestar ese servicio.</p>

      <h2>Cuánto tiempo los guardamos</h2>
      <ul className="list-disc space-y-1 pl-6">
        <li>Los documentos de una solicitud de instructor o empresa (identidad, registro, selfie, carta y video de muestra) se borran a los {RETENTION.openDays} días del último movimiento si la solicitud no se envió, se devolvió o se rechazó, y a los {RETENTION.approvedDays} días de aprobarla o de la última revalidación.</li>
        <li>Los documentos de tu formación académica se guardan mientras los tengas en tu cuenta. Puedes quitarlos cuando quieras.</li>
        <li>Tu cuenta, tu avance y tus certificados se guardan mientras tengas la cuenta abierta.</li>
        <li>Los datos de compras se guardan el tiempo que exigen las obligaciones contables y fiscales.</li>
        <li>Los cambios administrativos (roles, certificados, pagos) quedan en un registro interno para poder investigar errores o abusos.</li>
      </ul>

      <h2>Tus derechos</h2>
      <p>Puedes ver y corregir tus datos desde <Link className="text-brand-700 underline" href="/mi-cuenta">Mi cuenta</Link>. Para pedir una copia de tus datos o borrar tu cuenta, escríbenos desde la página de <Link className="text-brand-700 underline" href="/empresas">contacto</Link>. Los certificados emitidos pueden conservarse para que sigan siendo verificables, salvo que pidas anularlos.</p>

      <h2>Cambios</h2>
      <p>Si cambiamos esta política, actualizaremos la fecha de arriba y, si el cambio es importante, te avisaremos.</p>
    </article>
  );
}
