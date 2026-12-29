/**
 * Cuánto se guardan los documentos de las solicitudes (identidad, registro, selfie, carta y video de muestra).
 * Lo usan la tarea diaria que los borra y la política de privacidad: cambia el plazo solo aquí.
 */
export const RETENTION = {
  /** Días desde el último movimiento, si la solicitud no se envió, se devolvió o se rechazó. */
  openDays: 90,
  /** Días desde la aprobación o la última revalidación anual. */
  approvedDays: 365,
};
