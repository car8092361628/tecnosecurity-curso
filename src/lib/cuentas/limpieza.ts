import type { Database } from "../d1/consultas.ts";

/** Borra lo vencido: sesiones, códigos y conteos de intentos. Lo llama la tarea diaria. */
export async function cleanAccounts(db: Database) {
  const now = new Date().toISOString();
  await db.batch(["sessions", "verifications", "attempts"].map((table) => ({ sql: `DELETE FROM ${table} WHERE expires_at <= ?1`, params: [now] })));
}
