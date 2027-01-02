// De dónde salen la base de D1 y los archivos de R2, y cuándo los usa el sitio. En Vercel no hay D1 y todo sigue en Supabase.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createStorage, type R2Binding, type Store } from "../archivos/almacen.ts";
import { createD1Client, type Caller } from "./cliente.ts";
import type { Database } from "./consultas.ts";
import type { Row, SqlValue } from "./escritura.ts";

/** La parte de la conexión de Cloudflare que se usa. */
export type D1Binding = {
  prepare(sql: string): { bind(...values: SqlValue[]): unknown };
  batch(statements: never[]): Promise<{ results: unknown[] }[]>;
};
const shared = globalThis as typeof globalThis & { tecnosecurityD1?: D1Binding; tecnosecurityFiles?: R2Binding };

export const fromBinding = (binding: D1Binding): Database => ({
  async batch(statements) {
    const done = await binding.batch(statements.map(({ sql, params }) => binding.prepare(sql).bind(...params)) as never[]);
    return done.map((r) => r.results as Row[]);
  },
});

/** Lo llama worker/index.ts en cada visita: en Cloudflare la conexión llega con la petición. */
export function connectD1(env: { DB?: D1Binding; FILES?: R2Binding; DATA_BACKEND?: string }): void {
  const on = env.DATA_BACKEND === "d1";
  shared.tecnosecurityD1 = on ? env.DB : undefined;
  shared.tecnosecurityFiles = on ? env.FILES : undefined;
}

/** La base de D1 si el sitio la usa; si no, nada. */
export const d1Binding = (): D1Binding | undefined => shared.tecnosecurityD1;

/** El almacén de archivos si el sitio usa D1; si no, nada y los archivos siguen en Supabase. */
export function fileStore(): (Store & { binding: D1Binding }) | undefined {
  const { tecnosecurityD1: binding, tecnosecurityFiles: files } = shared;
  if (!binding) return undefined;
  if (!files) throw new Error("Falta el enlace FILES con el almacén R2");
  return { binding, files, db: fromBinding(binding), secret: signingSecret };
}

function signingSecret() {
  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < 32) throw new Error("Falta AUTH_SECRET (32 letras o más)");
  return secret;
}

/** Cliente con las mismas llamadas que supabase-js, pero todo sale de D1 y R2. Solo si el sitio los usa. */
export function ownClient(caller: () => Promise<Caller>, auth: object = {}): SupabaseClient {
  const store = fileStore()!;
  return { ...createD1Client(store.db, caller), storage: createStorage(store, caller), auth } as unknown as SupabaseClient;
}
