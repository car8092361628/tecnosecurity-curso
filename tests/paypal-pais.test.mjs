import assert from "node:assert/strict";
import test from "node:test";
import { paypalLocale } from "../src/i18n/config.ts";

test("la ventana de PayPal propone el país del alumno", () => {
  assert.equal(paypalLocale("es", "DO"), "es_DO");
  assert.equal(paypalLocale("es", "mx"), "es_MX");
  assert.equal(paypalLocale("es", "ES"), "es_ES");
  // PayPal rechaza es_PR, es_CU y es_GQ: ahí, y sin país conocido, se usa República Dominicana.
  for (const c of ["PR", "CU", "GQ", "XX", "DE", "", null, undefined]) assert.equal(paypalLocale("es", c), "es_DO");
  assert.equal(paypalLocale("pt", "PT"), "pt_PT");
  assert.equal(paypalLocale("pt", "AO"), "pt_BR");
  assert.equal(paypalLocale("en", "DO"), "en_US");
  assert.equal(paypalLocale("fr", "HT"), "fr_FR");
});
