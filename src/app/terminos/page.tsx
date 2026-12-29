import { getT } from "@/i18n/server";
import Link from "next/link";
import { getTenant } from "@/lib/tenant";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export const metadata = { title: "Términos de uso" };

export default async function TermsPage() {
  const { lang, t } = await getT();
  const name = isSupabaseConfigured() ? (await getTenant()).name : "TecnoSecurity";
  return (
    <article lang="es" className="mx-auto max-w-3xl space-y-4 px-4 py-16 text-slate-700 [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-slate-900">
      {lang !== "es" && <p lang={lang} className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{t("Este documento está disponible solo en español.")}</p>}
      <h1 className="text-3xl font-bold text-slate-900">Términos de uso</h1>
      <p className="text-sm text-slate-500">Última actualización: 28 de diciembre de 2026</p>
      <p>Al usar la plataforma de cursos de {name} aceptas estos términos.</p>

      <h2>Tu cuenta</h2>
      <p>Debes dar datos reales y cuidar el acceso a tu cuenta. Tu cuenta es personal: no la compartas. Podemos suspender cuentas que se usen para fraude, suplantación o para dañar a otras personas.</p>

      <h2>Cursos y certificados</h2>
      <p>Los cursos son para tu uso personal. No copies, revendas ni compartas su contenido sin permiso. Un certificado acredita que completaste el curso y aprobaste su evaluación; podemos anularlo si se obtuvo con trampa.</p>

      <h2>Pagos y reembolsos</h2>
      <p>Los precios se muestran en dólares y se cobran con PayPal, que también acepta tarjetas. Donde se ofrezca, también puedes pagar por transferencia bancaria: el curso se abre cuando confirmamos que el dinero llegó. Si un curso no es lo que esperabas, escríbenos dentro de los 7 días siguientes a la compra y revisaremos el reembolso, siempre que no hayas completado la mayor parte del curso ni descargado el certificado.</p>

      <h2>Instructores y empresas</h2>
      <p>Los instructores y empresas aprobados son responsables del contenido que publican y deben tener los derechos sobre él. Podemos retirar contenido que infrinja derechos de autor o estas reglas, y cualquiera puede reportarlo desde <Link className="text-brand-700 underline" href="/denunciar">Denunciar</Link>.</p>

      <h2>Responsabilidad</h2>
      <p>Hacemos lo posible para que el sitio funcione siempre, pero puede haber interrupciones. Los cursos tienen fines educativos y no sustituyen asesoría profesional.</p>

      <h2>Privacidad</h2>
      <p>El uso de tus datos se explica en la <Link className="text-brand-700 underline" href="/privacidad">Política de privacidad</Link>.</p>

      <h2>Contacto</h2>
      <p>Para cualquier duda, escríbenos desde la página de <Link className="text-brand-700 underline" href="/empresas">contacto</Link>.</p>
    </article>
  );
}
