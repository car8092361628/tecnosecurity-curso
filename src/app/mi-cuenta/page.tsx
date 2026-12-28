import { getT, pageMetadata } from "@/i18n/server";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { OnboardingBanner } from "@/components/onboarding-banner";
import { MODALITY_LABEL, certificateStatus, formatDate } from "@/lib/certificates";
import { tenantCourses } from "@/lib/tenant-courses";
import { localizeCourses } from "@/lib/course-translations";
import { publicVerifyUrl, siteLink } from "@/lib/tenant";
import { acceptInvitation } from "@/app/invitaciones/actions";

export const generateMetadata = pageMetadata("Mi cuenta");

function linkedInUrl(c: { code: string; course_title: string; issued_at: string; expires_at: string }, org: string, certUrl: string) {
  const issued = new Date(`${c.issued_at}T00:00:00`);
  const expires = new Date(`${c.expires_at}T00:00:00`);
  const params = new URLSearchParams({
    startTask: "CERTIFICATION_NAME",
    name: c.course_title,
    organizationName: org,
    issueYear: String(issued.getFullYear()),
    issueMonth: String(issued.getMonth() + 1),
    expirationYear: String(expires.getFullYear()),
    expirationMonth: String(expires.getMonth() + 1),
    certUrl,
    certId: c.code,
  });
  return `https://www.linkedin.com/profile/add?${params}`;
}

export default async function AccountPage({ searchParams }: PageProps<"/mi-cuenta">) {
  const { lang, t, tr } = await getT();
  const sp = await searchParams;
  const { supabase, user, profile, tenant } = await requireUser("/mi-cuenta");

  const { ids } = await tenantCourses(supabase, tenant.id);
  const offered = new Set(ids);
  const { data: progress } = await supabase
    .from("progress")
    .select("lesson_id, lessons(course_id, courses(id, slug, title, language))")
    .eq("user_id", user.id);
  const courses = new Map<string, { id: string; slug: string; title: string; language: string | null; done: number }>();
  for (const p of (progress ?? []) as unknown as { lessons: { course_id: string; courses: { id: string; slug: string; title: string; language: string | null } } | null }[]) {
    const c = p.lessons?.courses;
    if (!c || !offered.has(p.lessons!.course_id)) continue;
    const entry = courses.get(c.slug) ?? { ...c, done: 0 };
    entry.done += 1;
    courses.set(c.slug, entry);
  }

  const myCourses = await localizeCourses(supabase, lang, [...courses.values()]);

  const { data: certificates } = await supabase
    .from("certificates")
    .select("code, course_title, modality, issued_at, expires_at, revoked, last_name")
    .eq("user_id", user.id)
    .order("issued_at", { ascending: false });
  const verifyLinks = new Map(
    await Promise.all((certificates ?? []).map(async (c) => [c.code, await publicVerifyUrl(tenant, c.code)] as const)),
  );
  const { data: invitationRows } = await supabase.rpc("my_invitations");
  const invitations = (invitationRows ?? []) as { tenant_id: string; tenant_slug: string; tenant_name: string }[];

  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="text-3xl font-bold">{t("Hola, {name}", { name: profile?.first_name || (user.email ?? "") })}</h1>
      {sp.ok === "contrasena" && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{t("Tu contraseña se cambió correctamente.")}</p>}

      {sp.invitacion === "error" && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{t("No pudimos aceptar esa invitación. Puede que la empresa la haya retirado.")}</p>}
      {sp.invitacion === "correo" && (
        <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {t("Para aceptar la invitación primero comprueba que este correo es tuyo: pide el enlace para cambiar tu contraseña, ábrelo desde tu correo y vuelve a aceptar.")}{" "}
          <Link className="font-semibold underline" href="/recuperar">{t("Pedir el enlace")}</Link>
        </p>
      )}
      {invitations.length > 0 && (
        <section className="card mt-6">
          <h2 className="text-lg font-semibold">{t("Invitaciones de empresas")}</h2>
          <p className="mt-1 text-sm text-slate-600">{t("Al aceptar, la empresa verá tu nombre, tu correo y tu avance en sus cursos.")}</p>
          <ul className="mt-3 divide-y divide-slate-100">
            {invitations.map((i) => (
              <li key={i.tenant_id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="font-medium">{i.tenant_name}</span>
                <form action={acceptInvitation}>
                  <input type="hidden" name="tenant_id" value={i.tenant_id} />
                  <input type="hidden" name="next" value={siteLink(i.tenant_slug)} />
                  <button className="btn px-3 py-1 text-sm">{t("Aceptar e ir a su sitio")}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-6"><OnboardingBanner supabase={supabase} userId={user.id} /></div>
      <p className="mt-4 text-sm text-slate-600">
        <Link className="font-semibold text-brand-700" href="/primeros-pasos">{t("Primeros pasos")}</Link>
        {" · "}
        {t("¿Quieres registrar tu empresa o vender tus cursos?")} <Link className="font-semibold text-brand-700" href="/registro">{t("Ver mis solicitudes de registro")}</Link>
        {" · "}
        <Link className="font-semibold text-brand-700" href="/mi-cuenta/formacion">{t("Mi formación académica")}</Link>
        {" · "}
        <Link className="font-semibold text-brand-700" href="/mi-cuenta/seguridad">{t("Seguridad de la cuenta")}</Link>
      </p>

      <h2 className="mt-10 text-xl font-bold">{t("Mis cursos")}</h2>
      {courses.size === 0 ? (
        <p className="mt-2 text-slate-600">{t("Aún no empiezas ningún curso.")} <Link className="font-semibold text-brand-700" href="/cursos">{t("Ver cursos")}</Link></p>
      ) : (
        <ul className="mt-4 grid gap-3 md:grid-cols-2">
          {myCourses.map((c) => (
            <li key={c.slug} className="card">
              <Link href={`/cursos/${c.slug}`} className="font-bold hover:text-brand-700">{c.title}</Link>
              <p className="text-sm text-slate-500">{t(c.done === 1 ? "{n} lección vista" : "{n} lecciones vistas", { n: c.done })}</p>
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-10 text-xl font-bold">{t("Mis certificados")}</h2>
      {!certificates?.length ? (
        <p className="mt-2 text-slate-600">{t("Cuando apruebes un curso, tu certificado aparecerá aquí.")}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {certificates.map((c) => {
            const status = certificateStatus(c);
            return (
              <li key={c.code} className="card flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-bold">{c.course_title}</p>
                  <p className="text-sm text-slate-500">
                    {c.code} · {tr(MODALITY_LABEL[c.modality] ?? c.modality)} · {t("Vigente hasta {date}", { date: formatDate(c.expires_at, lang) })} · <span className="capitalize">{t(status)}</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a className="btn" href={`/api/certificados/${c.code}/pdf?apellido=${encodeURIComponent(c.last_name)}`}>PDF</a>
                  <a className="btn-secondary" href={linkedInUrl(c, tenant.name, verifyLinks.get(c.code) ?? "")} target="_blank" rel="noreferrer">{t("Agregar a LinkedIn")}</a>
                  <Link className="btn-secondary" href={`/verificar/${c.code}`}>{t("Ver verificación")}</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
