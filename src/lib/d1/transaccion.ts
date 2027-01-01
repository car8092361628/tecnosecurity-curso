// D1 no permite leer, decidir y escribir dentro de una misma transacción. Aquí se consigue lo mismo así:
//   1. la función lee lo que necesita y prepara sus escrituras;
//   2. todo se envía en un solo lote que primero repite las lecturas: si algo cambió, el lote se deshace;
//   3. en ese caso la función empieza de nuevo con los datos actuales.
// Por eso una función no debe tener efectos fuera de la base: puede ejecutarse más de una vez.
import { DatabaseError, type Database } from "./consultas.ts";
import { SERVER, writeError, type Batch, type Row, type SqlValue, type Statement, type Trusted } from "./escritura.ts";
import { actorParams, type Actor } from "./permisos.ts";

const ATTEMPTS = 6;
/** D1 admite 32 argumentos por función: las filas anchas se leen en tramos. */
const CHUNK = 30;

export class Transaction {
  readonly writer: Trusted | typeof SERVER;
  /** Quien llama a la función; `null` si es el servidor o alguien sin sesión. */
  readonly userId: string | null;
  private readonly db: Database;
  private readonly actor: [string | null, 0 | 1];
  private readonly checks: Statement[] = [];
  private readonly writes: Statement[] = [];

  constructor(db: Database, caller: Actor | typeof SERVER) {
    this.db = db;
    this.writer = caller === SERVER ? SERVER : { userId: caller.userId, mfa: caller.mfa, trusted: true };
    this.userId = caller === SERVER ? null : caller.userId;
    this.actor = actorParams(caller === SERVER ? { userId: null, mfa: false } : caller);
  }

  /**
   * Lee filas. `columns` son nombres o `{ alias: expresión }`; `from` sigue a FROM, con los valores en ?3, ?4... Si puede
   * dar varias filas debe llevar ORDER BY, porque al guardar se compara el resultado entero.
   */
  async read<T extends Row = Row>(columns: readonly string[] | Readonly<Record<string, string>>, from: string, ...values: SqlValue[]): Promise<T[]> {
    const entries = Array.isArray(columns) ? columns.map((c: string) => [c, c]) : Object.entries(columns);
    const names = entries.map(([name]) => name);
    const chunks: string[] = [];
    for (let i = 0; i < entries.length; i += CHUNK) chunks.push(`json_array(${entries.slice(i, i + CHUNK).map(([, sql]) => sql).join(", ")})`);
    const query = `SELECT json_group_array(json(fila)) AS filas FROM (SELECT json_array(${chunks.join(", ")}) AS fila FROM ${from})`;
    const params = [...this.actor, ...values];
    const used = Math.max(0, ...[...query.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
    const [[{ filas }]] = await this.db.batch([{ sql: query, params: params.slice(0, used) }]);
    this.checks.push({
      sql: `INSERT INTO guardia (permiso) SELECT -1 WHERE (${query}) IS NOT ?${used + 1}`, params: [...params.slice(0, used), filas as string],
    });
    return (JSON.parse(filas as string) as unknown[][][]).map((row) => Object.fromEntries(row.flat().map((value, i) => [names[i], value])) as T);
  }

  /** El resultado de una condición. */
  async holds(condition: string, ...values: SqlValue[]): Promise<boolean> {
    const [{ value }] = await this.read({ value: `coalesce(${condition}, 0)` }, "(SELECT 1)", ...values);
    return value === 1;
  }

  /** Añade una escritura, que se hará al terminar la función y en este orden. */
  write(batch: Batch): void {
    this.writes.push(...batch.statements);
  }

  /** Lo que no cumple esta condición de la función se deshace y vuelve como error. */
  fail(message: string): never {
    throw new DatabaseError("P0001", message);
  }

  async commit(): Promise<void> {
    if (!this.writes.length) return;
    try {
      await this.db.batch([...this.checks, ...this.writes]);
    } catch (error) {
      const { code, message } = writeError(error);
      throw new DatabaseError(code, message);
    }
  }
}

/** Ejecuta la función y guarda sus escrituras todas juntas, o ninguna. */
export async function transaction<T>(db: Database, caller: Actor | typeof SERVER, run: (tx: Transaction) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const tx = new Transaction(db, caller);
    try {
      const result = await run(tx);
      await tx.commit();
      return result;
    } catch (error) {
      if (attempt === ATTEMPTS || !(error instanceof DatabaseError) || error.code !== "40001") throw error;
    }
  }
}
