// Lo que envía cualquiera que usa el sitio: visitas, errores, solicitudes de información y denuncias. Todo tiene un tope
// para que nadie llene la base. También la limpieza de registros viejos.
import { bulkBatch, insertBatch } from "./escritura.ts";
import { superAdmin } from "./permisos.ts";
import { before, left, trim } from "./textos.ts";
import type { Transaction } from "./transaccion.ts";

const since = (milliseconds: number) => new Date(Date.now() - milliseconds).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TENANT = "(SELECT id FROM tenants WHERE id = ?1)";

type View = { p_tenant: string | null; p_path: string | null; p_referrer: string | null; p_device: string | null; p_visitor: string | null };
/** Hasta 600 visitas por minuto en toda la plataforma y 60 por visitante. Lo que pase de ahí no se cuenta. */
export async function trackView(tx: Transaction, { p_tenant, p_path, p_referrer, p_device, p_visitor }: View): Promise<null> {
  if (!p_path?.startsWith("/")) return null;
  const visitor = left(p_visitor ?? "", 40) || null;
  const device = p_device === "movil" || p_device === "tableta" ? p_device : "escritorio";
  tx.write(bulkBatch([{
    sql: `INSERT INTO page_views (tenant_id, path, referrer, device, visitor, user_id) SELECT ${TENANT}, ?2, ?3, ?4, ?5, ?6
      WHERE (SELECT count(*) < 600 AND count(CASE WHEN visitor = ?5 THEN 1 END) < 60 FROM page_views WHERE created_at > ?7)`,
    params: [p_tenant, left(before(before(p_path, "?"), "#"), 300), left(p_referrer ?? "", 200) || null, device, visitor, tx.userId, since(MINUTE)],
  }], tx.writer));
  return null;
}

type Failure = Record<"p_tenant" | "p_source" | "p_message" | "p_digest" | "p_path" | "p_stack" | "p_user_agent", string | null>;
/** Hasta 300 errores por minuto en toda la plataforma. */
export async function logError(tx: Transaction, e: Failure): Promise<null> {
  if (!trim(e.p_message)) return null;
  const cut = (text: string | null, max: number) => (text === null || text === undefined ? null : left(text, max));
  tx.write(bulkBatch([{
    sql: `INSERT INTO app_errors (tenant_id, source, message, digest, path, stack, user_agent, user_id) SELECT ${TENANT}, ?2, ?3, ?4, ?5, ?6, ?7, ?8
      WHERE (SELECT count(*) FROM app_errors WHERE created_at > ?9) < 300`,
    params: [
      e.p_tenant, e.p_source === "servidor" ? "servidor" : "navegador", cut(e.p_message, 1000), cut(e.p_digest, 100),
      e.p_path === null || e.p_path === undefined ? null : left(before(e.p_path, "?"), 300), cut(e.p_stack, 4000), cut(e.p_user_agent, 300), tx.userId, since(MINUTE),
    ],
  }], tx.writer));
  return null;
}

type Lead = Record<"p_name" | "p_company" | "p_email", string | null> & { p_tenant: string | null } & Partial<
  Record<"p_phone" | "p_country" | "p_employees" | "p_message", string | null>
>;
/** Una empresa pide información. */
export async function submitSalesLead(tx: Transaction, lead: Lead): Promise<null> {
  const email = trim(lead.p_email).toLowerCase();
  const recent = (condition: string, limit: number, time: string, ...values: string[]) =>
    tx.holds(`(SELECT count(*) FROM sales_leads WHERE created_at > ?3${condition}) >= ${limit}`, time, ...values);
  if (await recent(" AND lower(email) = ?4", 3, since(DAY), email)) tx.fail("Ya recibimos tu solicitud. Te escribiremos pronto.");
  if (await recent("", 30, since(HOUR))) tx.fail("Recibimos muchas solicitudes en este momento. Intenta de nuevo en un rato.");
  const [tenant] = lead.p_tenant ? await tx.read<{ id: string }>(["id"], "tenants WHERE id = ?3", lead.p_tenant) : [];
  tx.write(
    insertBatch("sales_leads", [{
      tenant_id: tenant?.id ?? null, name: trim(lead.p_name), company: trim(lead.p_company), email, phone: left(trim(lead.p_phone), 40),
      country: left(trim(lead.p_country), 60), employees: lead.p_employees ?? "", message: left(trim(lead.p_message), 2000),
    }], tx.writer),
  );
  return null;
}

const REASONS = ["inapropiado", "copiado", "fraude", "enganoso", "otro"];
type Report = { p_tenant: string; p_type: string; p_target: string; p_reason: string; p_details: string | null };
export async function submitReport(tx: Transaction, { p_tenant, p_type, p_target, p_reason, p_details }: Report): Promise<string> {
  if (!tx.userId) return "Inicia sesión para denunciar.";
  if (!["course", "instructor"].includes(p_type) || !REASONS.includes(p_reason)) return "Datos inválidos.";
  const [target] =
    p_type === "course"
      ? await tx.read<{ label: string }>({ label: "title" }, "courses WHERE id = ?3 AND tenant_id = ?4", p_target, p_tenant)
      : await tx.read<{ label: string }>({ label: "display_name" }, "instructors WHERE user_id = ?3 AND tenant_id = ?4", p_target, p_tenant);
  if (!target) return "No encontramos lo que quieres denunciar.";
  if (await tx.holds("(SELECT count(*) FROM content_reports WHERE reporter_id = ?1 AND created_at > ?3) >= 5", since(DAY))) {
    return "Ya enviaste varias denuncias hoy. Intenta mañana.";
  }
  const open = "EXISTS (SELECT 1 FROM content_reports WHERE reporter_id = ?1 AND target_type = ?3 AND target_id = ?4 AND status = 'open')";
  if (await tx.holds(open, p_type, p_target)) return "Ya denunciaste esto. Lo estamos revisando.";
  tx.write(
    insertBatch("content_reports", [{
      reporter_id: tx.userId, tenant_id: p_tenant, target_type: p_type, target_id: p_target, target_label: left(target.label, 200), reason: p_reason,
      details: left(trim(p_details), 2000),
    }], tx.writer),
  );
  return "ok";
}

/** Borra las visitas de hace más de 180 días y los errores resueltos de hace más de 30. Devuelve cuántos había. */
export async function purgeOld(tx: Transaction): Promise<{ views: number; errors: number }> {
  if (!(await tx.holds(superAdmin))) tx.fail("Sin permiso");
  const [oldViews, oldErrors] = [since(180 * DAY), since(30 * DAY)];
  const [views] = await tx.read<{ n: number }>({ n: "count(*)" }, "page_views WHERE created_at < ?3", oldViews);
  const [errors] = await tx.read<{ n: number }>({ n: "count(*)" }, "app_errors WHERE resolved = 1 AND created_at < ?3", oldErrors);
  tx.write(bulkBatch([
    { sql: "DELETE FROM page_views WHERE created_at < ?1", params: [oldViews] },
    { sql: "DELETE FROM app_errors WHERE resolved = 1 AND created_at < ?1", params: [oldErrors] },
  ], tx.writer));
  return { views: views.n, errors: errors.n };
}

/** Borra el registro de documentos de solicitudes cuyo archivo ya no está guardado. Devuelve cuántos eran. */
export async function forgetDocuments(tx: Transaction, { p_paths }: { p_paths: string[] }): Promise<number> {
  const gone = (list: string) => `path IN (SELECT value FROM json_each(${list}))
    AND NOT EXISTS (SELECT 1 FROM stored_files o WHERE o.bucket = 'application-files' AND o.path = application_files.path)`;
  const paths = JSON.stringify(p_paths);
  const [found] = await tx.read<{ n: number }>({ n: "count(*)" }, `application_files WHERE ${gone("?3")}`, paths);
  tx.write(bulkBatch([{ sql: `DELETE FROM application_files WHERE ${gone("?1")}`, params: [paths] }], tx.writer));
  return found.n;
}
