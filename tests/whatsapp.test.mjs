import assert from "node:assert/strict";
import test from "node:test";
import { normalizeWhatsapp, whatsappUrl } from "../src/lib/whatsapp.ts";

test("el número de WhatsApp queda con código de país y solo cifras", () => {
  assert.equal(normalizeWhatsapp("+1 (809) 555-0100"), "18095550100");
  // Dominicano escrito sin el 1.
  for (const n of ["809-555-0100", "829 555 0100", "849.555.0100"]) assert.match(normalizeWhatsapp(n), /^18[024]95550100$/);
  assert.equal(normalizeWhatsapp("0034 612 345 678"), "34612345678");
  assert.equal(normalizeWhatsapp("  "), "");
  for (const n of ["555-0100", "0809555010", "hola", "18095550100 ext 2", "1234567890123456"]) assert.equal(normalizeWhatsapp(n), null, n);
});

test("el mensaje viaja codificado en el enlace", () => {
  assert.equal(whatsappUrl("18095550100", "Curso «A&B» #1"), "https://wa.me/18095550100?text=Curso%20%C2%ABA%26B%C2%BB%20%231");
});
