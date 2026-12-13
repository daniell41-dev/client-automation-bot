/**
 * T-240: cuánto espera el asistente, después del último mensaje que la dueña
 * escribe desde la app WhatsApp Business, para retomar ese chat. Vive aparte
 * (como `seguimientos-opciones.ts`) para que `config-schema.ts` lo use sin
 * importar el motor.
 *
 * Lista cerrada a propósito: menos de 15 minutos haría que el asistente entre
 * en medio de una charla en la que ella solo tarda en contestar, y más de 12
 * horas dejaría al cliente sin atención más que la pausa larga de "Tomar chat".
 * El default de una hora es el punto medio que se eligió con Valero.
 */
export const OPCIONES_RELEVO_MIN = [15, 30, 60, 120, 720] as const;
export const RELEVO_MIN_DEFAULT = 60;
