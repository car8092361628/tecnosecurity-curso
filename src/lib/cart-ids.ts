/** Carrito: ids de cursos guardados en una cookie, separados por puntos. Los precios nunca se guardan aquí. */
export const CART_COOKIE = "ts_carrito";
export const CART_MAX = 20;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Lee la cookie sin confiar en ella: solo ids válidos, sin repetir y hasta el máximo. */
export function parseCart(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").toLowerCase().split(".").filter((id) => UUID.test(id)))].slice(0, CART_MAX);
}

export const serializeCart = (ids: string[]) => ids.join(".");
