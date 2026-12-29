import { cache } from "react";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import { CART_COOKIE, parseCart, serializeCart } from "@/lib/cart-ids";

export async function cartIds() {
  return parseCart((await cookies()).get(CART_COOKIE)?.value);
}

/** Solo desde una acción o una ruta de la API (una página no puede escribir cookies). */
export async function saveCart(ids: string[]) {
  const store = await cookies();
  if (ids.length) store.set(CART_COOKIE, serializeCart(ids), { path: "/", httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 90 });
  else store.delete(CART_COOKIE);
}

/** Saca del carrito los cursos ya comprados. */
export async function removeFromCart(courseIds: (string | null)[]) {
  const ids = await cartIds();
  const left = ids.filter((id) => !courseIds.includes(id));
  if (left.length !== ids.length) await saveCart(left);
}

export type CartCourse = { id: string; slug: string; title: string; image_url: string | null; price_cents: number; currency: string };

/**
 * Cursos del carrito que se pueden comprar ahora en este sitio, con el precio de hoy. Se omiten los de otra empresa,
 * los que ya no están a la venta y los que el alumno ya tiene.
 */
export const cartCourses = cache(async (): Promise<CartCourse[]> => {
  const ids = await cartIds();
  if (!ids.length) return [];
  const { supabase, user, tenant } = await getCurrentUser();
  const [{ data: courses }, { data: enrolled }] = await Promise.all([
    supabase.from("courses").select("id, slug, title, image_url, price_cents, currency").in("id", ids).eq("tenant_id", tenant.id).eq("published", true).gt("price_cents", 0),
    user ? supabase.from("enrollments").select("course_id").eq("user_id", user.id).in("course_id", ids) : Promise.resolve({ data: [] }),
  ]);
  const owned = new Set((enrolled ?? []).map((e) => e.course_id));
  return ids.flatMap((id) => (courses ?? []).find((c) => c.id === id && !owned.has(id)) ?? []);
});
