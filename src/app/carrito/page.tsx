import Link from "next/link";
import { getPayPalLocale, getT, pageMetadata } from "@/i18n/server";
import { getCurrentUser } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { SetupNotice } from "@/components/setup-notice";
import { CourseCheckout } from "@/components/course-checkout";
import { cartCourses } from "@/lib/cart";
import { CART_MAX } from "@/lib/cart-ids";
import { formatPrice, isPayPalConfigured } from "@/lib/paypal";
import { removeCourse } from "./actions";

export const generateMetadata = pageMetadata("Tu carrito", { robots: { index: false } });

export default async function CartPage({ searchParams }: PageProps<"/carrito">) {
  if (!isSupabaseConfigured()) return <SetupNotice />;
  const { listo, lleno } = await searchParams;
  const { lang, t } = await getT();
  const [{ user }, courses] = await Promise.all([getCurrentUser(), cartCourses()]);
  const currency = courses[0]?.currency;
  const total = formatPrice(courses.reduce((sum, c) => sum + c.price_cents, 0), currency, lang);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold">{t("Tu carrito")}</h1>
      {listo && (
        <p className="mt-4 rounded-lg bg-emerald-50 p-4 text-emerald-900">
          {t("¡Listo! Ya estás inscrito en los cursos que compraste.")} <Link href="/mi-cuenta" className="font-semibold underline">{t("Ir a mis cursos")}</Link>
        </p>
      )}
      {lleno && <p className="mt-4 rounded-lg bg-amber-50 p-4 text-amber-900">{t("El carrito admite hasta {n} cursos. Quita uno o paga primero estos.", { n: CART_MAX })}</p>}

      {courses.length === 0 ? (
        !listo && (
          <div className="card mt-6">
            <p className="text-slate-600">{t("Tu carrito está vacío.")}</p>
            <Link href="/cursos" className="btn mt-4">{t("Ver cursos")}</Link>
          </div>
        )
      ) : (
        <div className="mt-6 grid gap-8 md:grid-cols-[3fr_2fr]">
          <div>
            <ul className="space-y-3">
              {courses.map((c) => (
                <li key={c.id} className="card flex items-center gap-4 p-4">
                  <div className="bg-brand-gradient aspect-video w-24 shrink-0 overflow-hidden rounded-lg sm:w-32">
                    {c.image_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.image_url} alt="" className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link href={`/cursos/${c.slug}`} className="font-bold leading-snug hover:underline">{c.title}</Link>
                    <p className="mt-1 font-semibold">{formatPrice(c.price_cents, c.currency, lang)}</p>
                    <form action={removeCourse} className="mt-1">
                      <input type="hidden" name="courseId" value={c.id} />
                      <button className="text-sm text-red-600 hover:underline" aria-label={t("Quitar {title} del carrito", { title: c.title })}>{t("Quitar del carrito")}</button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
            <Link href="/cursos" className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">{t("Seguir viendo cursos")}</Link>
          </div>
          <section className="bg-brand-gradient h-fit rounded-2xl p-6 text-white">
            <h2 className="text-sm font-semibold text-white/85">{courses.length === 1 ? t("Total por {n} curso", { n: 1 }) : t("Total por {n} cursos", { n: courses.length })}</h2>
            <div className="mt-1">
              {user ? (
                // Al cambiar los cursos se vuelve a pedir el cupón: el descuento mostrado era para la lista anterior.
                <CourseCheckout key={courses.map((c) => c.id).join()} courseIds={courses.map((c) => c.id)} clientId={isPayPalConfigured() ? process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID! : null} paypalLocale={await getPayPalLocale()} priceLabel={total} />
              ) : (
                <>
                  <p className="mb-3 text-3xl font-extrabold">{total}</p>
                  <Link href="/login?next=/carrito" className="btn-light">{t("Inicia sesión para comprar")}</Link>
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
