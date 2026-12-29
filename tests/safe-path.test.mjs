// node --experimental-strip-types --test tests/safe-path.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { safePath } from "../src/lib/safe-path.ts";

test("las direcciones de otro sitio vuelven al inicio", () => {
  for (const v of ["//evil.example", "/\\evil.example", "/\\/evil.example", "\\\\evil.example", "https://evil.example", "/\t/evil.example", "/\n//evil.example", "/.//evil.example", "/a/..//evil.example", "javascript:alert(1)", "", null, undefined, 5]) {
    assert.equal(safePath(v), "/", JSON.stringify(v));
  }
  assert.equal(safePath("//evil.example", "/mi-cuenta"), "/mi-cuenta");
});

test("las rutas de este sitio se conservan", () => {
  for (const v of ["/", "/cursos", "/cursos/redes?msg=a%20b#temario", "/admin/empresa?x=1&y=/z", "/registro/instructor"]) assert.equal(safePath(v), v);
});
