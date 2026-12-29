"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cartIds, saveCart } from "@/lib/cart";
import { CART_MAX, parseCart } from "@/lib/cart-ids";

/** Agrega un curso y lleva al carrito. No hace falta haber entrado: la cuenta se pide al pagar. */
export async function addToCart(formData: FormData) {
  const [id] = parseCart(String(formData.get("courseId") ?? ""));
  const ids = await cartIds();
  if (id && !ids.includes(id)) {
    if (ids.length >= CART_MAX) redirect("/carrito?lleno=1");
    await saveCart([...ids, id]);
  }
  revalidatePath("/", "layout");
  redirect("/carrito");
}

export async function removeCourse(formData: FormData) {
  const id = String(formData.get("courseId") ?? "");
  await saveCart((await cartIds()).filter((x) => x !== id));
  revalidatePath("/", "layout");
  redirect("/carrito");
}
