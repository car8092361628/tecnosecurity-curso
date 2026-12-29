import assert from "node:assert/strict";
import test from "node:test";
import { CART_MAX, parseCart, serializeCart } from "../src/lib/cart-ids.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("el carrito solo acepta ids válidos, sin repetir y hasta el máximo", () => {
  assert.deepEqual(parseCart(undefined), []);
  assert.deepEqual(parseCart(""), []);
  assert.deepEqual(parseCart(`${id(1)}.${id(2)}.${id(1)}.x'; drop table.${id(3).toUpperCase()}`), [id(1), id(2), id(3)]);
  assert.equal(parseCart(Array.from({ length: 50 }, (_, i) => id(i)).join(".")).length, CART_MAX);
  assert.deepEqual(parseCart(serializeCart([id(4), id(5)])), [id(4), id(5)]);
});
