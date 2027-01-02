// Las funciones de la base que escriben, con los mismos nombres, argumentos, respuestas y avisos que en supabase/*.sql.
// tests/d1/acciones.mjs compara lo que responden y lo que dejan guardado con Postgres. Lo que pasa al
// crear una cuenta (apply_invitations y el alta) está en src/lib/cuentas.
import { DatabaseError, type Database } from "./consultas.ts";
import { SERVER } from "./escritura.ts";
import { startExamAttempt, submitExamAttempt } from "./examenes.ts";
import { completeOrder, confirmTransfer, redeemCoupon, refundOrder, voidTransfer } from "./pagos.ts";
import type { Actor } from "./permisos.ts";
import { acceptInvitation, createTenant, importMembers, joinTenant, setMemberRole } from "./personas.ts";
import { forgetDocuments, logError, purgeOld, submitReport, submitSalesLead, trackView } from "./registros.ts";
import {
  applicationProblems, confirmRevalidation, enforceRevalidation, reviewApplication, storeContactCode, submitApplication, verifyContactCode,
} from "./solicitudes.ts";
import { transaction } from "./transaccion.ts";

const SAME_ID = "Ya hay otra solicitud con esa identificación.";
const SAME_SLUG = "Esa dirección corta ya la usa otra empresa: pide una corrección al solicitante.";

/** `duplicate` es la respuesta cuando lo que se guarda choca con algo que debe ser único. */
export const ACTIONS = {
  start_exam_attempt: { access: "signed-in", run: startExamAttempt },
  submit_exam_attempt: { access: "signed-in", run: submitExamAttempt },

  complete_order: { access: "server", run: completeOrder },
  refund_order: { access: "server", run: refundOrder },
  confirm_transfer: { access: "server", run: confirmTransfer },
  void_transfer: { access: "server", run: voidTransfer },
  redeem_coupon: { access: "server", run: redeemCoupon },

  join_tenant: { access: "signed-in", run: joinTenant },
  create_tenant: { access: "signed-in", run: createTenant },
  set_member_role: { access: "signed-in", run: setMemberRole },
  accept_invitation: { access: "signed-in", run: acceptInvitation },
  import_members: { access: "signed-in", run: importMembers },

  application_problems: { access: "signed-in", run: applicationProblems },
  submit_application: { access: "signed-in", run: submitApplication, duplicate: SAME_ID },
  review_application: { access: "signed-in", run: reviewApplication, duplicate: SAME_SLUG },
  confirm_revalidation: { access: "signed-in", run: confirmRevalidation },
  enforce_revalidation: { access: "signed-in", run: enforceRevalidation },
  store_contact_code: { access: "server", run: storeContactCode },
  verify_contact_code: { access: "signed-in", run: verifyContactCode },

  track_view: { access: "anyone", run: trackView },
  log_error: { access: "anyone", run: logError },
  submit_sales_lead: { access: "anyone", run: submitSalesLead },
  submit_report: { access: "signed-in", run: submitReport },
  forget_documents: { access: "server", run: forgetDocuments },
  admin_purge_old: { access: "signed-in", run: purgeOld },
} as const;

export type ActionName = keyof typeof ACTIONS;
type Run<N extends ActionName> = (typeof ACTIONS)[N]["run"];
export type ActionArguments<N extends ActionName> = Parameters<Run<N>> extends [unknown, infer A] ? A : Record<string, never>;
export type ActionResult<N extends ActionName> = Awaited<ReturnType<Run<N>>>;

export async function callAction<N extends ActionName>(db: Database, name: N, args: ActionArguments<N>, caller: Actor | typeof SERVER): Promise<ActionResult<N>> {
  const action: { access: string; run: unknown; duplicate?: string } = ACTIONS[name];
  if (caller !== SERVER && (action.access === "server" || (action.access === "signed-in" && !caller.userId))) {
    throw new DatabaseError("42501", "Sin permiso");
  }
  const run = action.run as (tx: unknown, given: unknown) => Promise<ActionResult<N>>;
  try {
    return await transaction(db, caller, (tx) => run(tx, args));
  } catch (error) {
    if (action.duplicate && error instanceof DatabaseError && error.code === "23505") return action.duplicate as ActionResult<N>;
    throw error;
  }
}
