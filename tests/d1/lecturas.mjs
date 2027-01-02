// Las lecturas que aparecen en el código del sitio: tabla y columnas de cada `.from("x")....select("y")`.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const files = readdirSync("src", { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !f.parentPath.includes("lib/d1"))
  .map((f) => readFileSync(`${f.parentPath}/${f.name}`, "utf8"));
const constants = Object.fromEntries(files.flatMap((text) => [...text.matchAll(/const ([A-Z_]+) =\s*"([^"]+)"/g)].map((m) => [m[1], m[2]])));
const SELECTS = files.flatMap((text) =>
  [...text.matchAll(/\.from\("([a-z_]+)"\)((?:(?!\.from\()[^;])*?)\.select\((?:"([^"]*)"|`([^`]*)`|([A-Z_]+))?/g)].map(([, table, , plain, template, constant]) => {
    const resolve = (key) => constants[key] ?? assert.fail(`No se encontró la constante ${key}`);
    return [table, plain ?? template?.replace(/\$\{([A-Z_]+)\}/g, (_, key) => resolve(key)) ?? (constant ? resolve(constant) : "*")];
  }),
);
export const SITE_READS = [...new Map(SELECTS.map((s) => [s.join(" "), s])).values()];
