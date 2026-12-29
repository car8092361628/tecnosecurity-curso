import Link from "next/link";
import { getT } from "@/i18n/server";
import { cartIds } from "@/lib/cart";
import { addToCart } from "@/app/carrito/actions";

/** Para comprar varios cursos juntos. Va sobre el fondo de color de la página del curso. */
export async function AddToCart({ courseId }: { courseId: string }) {
  const { t } = await getT();
  const className = "inline-flex rounded-lg border border-white/70 px-4 py-2 font-semibold text-white transition hover:bg-white/15";
  if ((await cartIds()).includes(courseId)) return <p className="mt-4"><Link href="/carrito" className={className}>{t("Ya está en tu carrito: ver carrito")}</Link></p>;
  return (
    <form action={addToCart} className="mt-4">
      <input type="hidden" name="courseId" value={courseId} />
      <button className={className}>{t("Agregar al carrito")}</button>
    </form>
  );
}
