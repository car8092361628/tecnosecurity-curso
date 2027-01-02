// Compara quién puede subir, ver, reemplazar y borrar archivos en la versión de Cloudflare con las políticas de Storage de
// Supabase, y los límites de cada bucket. Necesita lo mismo que equivalencia.mjs.
//   node --experimental-strip-types --test tests/d1/archivos.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUCKETS, fileAllowed, fileVisible, registerFile } from "../../src/lib/d1/archivos.ts";
import { LOAD, db, postgres, quote } from "./bases.mjs";
import { DATA, FILES } from "./datos.mjs";

const sqlite = { async batch(statements) { return statements.map(({ sql, params }) => db.prepare(sql).all(...params)); } };
const pick = (list, count) => list.filter((_, n) => n % Math.ceil(list.length / count) === 0);

test("los buckets tienen los mismos límites y tipos", () => {
  const expected = postgres("select json_object_agg(id, json_build_object('public', public, 'maxBytes', file_size_limit, 'types', allowed_mime_types)) from storage.buckets;");
  const actual = Object.fromEntries(Object.entries(BUCKETS).map(([id, b]) => [id, { public: b.public ?? false, maxBytes: b.maxBytes, types: b.types }]));
  const sorted = (buckets) => Object.fromEntries(Object.entries(buckets).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, b]) => [id, { ...b, types: [...b.types].sort() }]));
  assert.deepEqual(sorted(actual), sorted(expected));
});

test("las mismas personas pueden subir, ver, reemplazar y borrar cada archivo", async () => {
  const people = DATA.users.flatMap((u) => [{ userId: u.id, mfa: true }, { userId: u.id, mfa: false }]);
  const byBucket = Object.keys(BUCKETS).flatMap((bucket) => pick(FILES.filter((f) => f.bucket === bucket), 40));
  const odd = [
    ...DATA.users.slice(0, 4).map((u) => ({ bucket: "submissions", path: `${u.id}/x.pdf` })), { bucket: "course-files", path: "no-es-un-curso/x.pdf" },
    { bucket: "tenant-logos", path: `otra/${DATA.tenants[0].id}/x.png` }, { bucket: "application-files", path: "no-existe/x.pdf" },
  ];
  const files = [...byBucket, ...odd];
  const expected = postgres(`${LOAD}
    create temp table r (n int, res jsonb) on commit drop;
    do $t$
    declare p record; f record; v_see boolean; v_add boolean; v_change boolean; v_drop boolean; v_count int; n int := 0;
    begin
      for p in select e->>'userId' as uid, (e->>'mfa')::boolean as mfa from jsonb_array_elements(${quote(people)}) with ordinality x(e, o) order by o loop
        perform set_config('request.jwt.claim.sub', p.uid, true), set_config('request.jwt.claims',
          json_build_object('sub', p.uid, 'aal', case when p.mfa then 'aal2' else 'aal1' end)::text, true);
        for f in select e->>'bucket' as bucket, e->>'path' as path from jsonb_array_elements(${quote(files)}) with ordinality x(e, o) order by o loop
          v_add := false; v_change := false; v_drop := false;
          set local role authenticated;
          select exists (select 1 from storage.objects where bucket_id = f.bucket and name = f.path) into v_see;
          begin
            insert into storage.objects (bucket_id, name) values (f.bucket, f.path);
            v_add := true; raise exception using errcode = 'ZZ001';
          exception when sqlstate 'ZZ001' or insufficient_privilege then null; end;
          begin
            update storage.objects set name = name where bucket_id = f.bucket and name = f.path;
            get diagnostics v_count = row_count; v_change := v_count > 0; raise exception using errcode = 'ZZ001';
          exception when sqlstate 'ZZ001' or insufficient_privilege then null; end;
          begin
            delete from storage.objects where bucket_id = f.bucket and name = f.path;
            get diagnostics v_count = row_count; v_drop := v_count > 0; raise exception using errcode = 'ZZ001';
          exception when sqlstate 'ZZ001' or insufficient_privilege then null; end;
          reset role;
          insert into r values (n, jsonb_build_array(v_add, v_see, v_change, v_drop));
          n := n + 1;
        end loop;
      end loop;
    end $t$;
    select json_agg(res order by n) from r;`);
  const stored = new Set(FILES.map((f) => `${f.bucket}|${f.path}`));
  const counts = {};
  const differences = [];
  let n = 0;
  for (const caller of people) {
    for (const { bucket, path } of files) {
      const exists = stored.has(`${bucket}|${path}`);
      const may = (command) => fileAllowed(sqlite, command, bucket, path, caller);
      const actual = [await may("insert"), await fileVisible(sqlite, bucket, path, caller), exists && (await may("replace")), exists && (await may("delete"))];
      ["insert", "select", "replace", "delete"].forEach((command, i) => { const c = (counts[`${bucket} ${command}`] ??= [0, 0]); c[Number(expected[n][i])]++; });
      if (JSON.stringify(actual) !== JSON.stringify(expected[n])) differences.push({ bucket, path, caller, postgres: expected[n], d1: actual });
      n++;
    }
  }
  if (process.env.DETALLE) console.log(n, counts);
  assert.deepEqual(differences.slice(0, 5), []);
  // Cada permiso se probó con alguien que lo tiene y con alguien que no.
  const onlyOne = Object.entries(counts).filter(([, [no, yes]]) => !no || !yes).map(([name]) => name).sort();
  assert.deepEqual(onlyOne, ["academic-files replace", "application-files replace", "submissions replace"]);
});

test("sin sesión solo se ven los logos, y registrar un archivo respeta el permiso", async () => {
  const nobody = { userId: null, mfa: false };
  for (const { bucket, path } of FILES) {
    assert.equal(await fileVisible(sqlite, bucket, path, nobody), bucket === "tenant-logos");
    for (const command of ["insert", "replace", "delete"]) assert.equal(await fileAllowed(sqlite, command, bucket, path, nobody), false);
  }
  const [me, other] = DATA.users;
  const file = (path, replace = false) => ({ bucket: "academic-files", path, size: 5, type: "application/pdf", replace });
  const as = { userId: me.id, mfa: false };
  assert.equal(await registerFile(sqlite, file(`${me.id}/nuevo.pdf`), as), "created");
  assert.equal(await registerFile(sqlite, file(`${me.id}/nuevo.pdf`), as), "exists");
  assert.equal(await registerFile(sqlite, file(`${me.id}/nuevo.pdf`, true), as), "denied");
  assert.equal(await registerFile(sqlite, file(`${other.id}/nuevo.pdf`), as), "denied");
  assert.equal(await registerFile(sqlite, file(`${me.id}/otro.pdf`), nobody), "denied");
});
