// De dónde sale la base de D1 y cuándo la usa el sitio (datos y cuentas). En Vercel no hay D1 y todo sigue en Supabase.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createD1Client, type Caller } from "./cliente.ts";
import type { Database } from "./consultas.ts";
import type { Row, SqlValue } from "./escritura.ts";

/** La parte de la conexión de Cloudflare que se usa. */
export type D1Binding = {
  prepare(sql: string): { bind(...values: SqlValue[]): unknown };
  batch(statements: never[]): Promise<{ results: unknown[] }[]>;
};
const shared = globalThis as typeof globalThis & { tecnosecurityD1?: D1Binding };

export const fromBinding = (binding: D1Binding): Database => ({
  async batch(statements) {
    const done = await binding.batch(statements.map(({ sql, params }) => binding.prepare(sql).bind(...params)) as never[]);
    return done.map((r) => r.results as Row[]);
  },
});

/** Lo llama worker/index.ts en cada visita: en Cloudflare la conexión llega con la petición. */
export function connectD1(env: { DB?: D1Binding; DATA_BACKEND?: string }): void {
  shared.tecnosecurityD1 = env.DB && env.DATA_BACKEND === "d1" ? env.DB : undefined;
}

/** La base de D1 si el sitio la usa; si no, nada. */
export const d1Binding = (): D1Binding | undefined => shared.tecnosecurityD1;

/** Si el sitio usa D1, los datos y funciones salen de allí; los archivos siguen en Supabase. */
export function withD1(supabase: SupabaseClient, caller: () => Promise<Caller>): SupabaseClient {
  if (!shared.tecnosecurityD1) return supabase;
  return Object.assign(supabase, createD1Client(fromBinding(shared.tecnosecurityD1), caller)) as unknown as SupabaseClient;
}
