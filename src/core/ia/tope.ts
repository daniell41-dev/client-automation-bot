/**
 * T-147: tope mensual de consultas a la IA por negocio, según su plan.
 *
 * Con la IA paga, cada consulta cuesta (precios de los planes en `PRECIO_PLAN_COP`, T-207). El plan Plus se vende a $79.900 COP
 * al mes, así que el gasto de IA de un negocio tiene que quedar acotado
 * para que ese precio siga dejando margen. La cuenta, con Gemini 3.6 Flash
 * a precio de lista (US$1,50 entrada / US$7,50 salida por millón de tokens)
 * y lo medido con el catálogo del mayorista de jeans (~3.500 tokens de
 * entrada y ~600 de salida por consulta), da ~US$0,01 por consulta: 500
 * consultas ≈ US$5 al mes, una cuarta parte del plan.
 *
 * Al llegar al tope el asistente NO se calla: sigue atendiendo con el motor
 * guiado (menú, pedido, citas, comprobantes), que no usa IA y no cuesta.
 * Lo que se pierde hasta fin de mes es la conversación libre.
 *
 * Se cuentan "consultas" (llamadas a la IA), no mensajes: una foto o una
 * nota de voz son una consulta más, y eso es lo que factura Google.
 */

import type { PlanId } from "@/core/planes";
import type { AiUsageRepository } from "@/core/storage/usage-repository";

/**
 * T-207: consultas a la IA por mes, para que la IA nunca pase del 25 % del
 * precio del plan (`PRECIO_PLAN_COP`) aun con el precio de lista de Gemini
 * desde el 1 de enero de 2027. Medido en el examen (dic-2026, después de
 * T-208): ~5.200 tokens de entrada y ~100 de salida por consulta → ~US$0,0086
 * ≈ $34 COP a $4.000 el dólar. Plus: 600 × $34 ≈ $20.400 (25 % de $79.900).
 *
 * Antes eran 500 / 2.000 / 4.000: con el precio de enero, un Pro o un
 * Premium que usara todo su tope dejaba muy poco margen. Si el costo real
 * resulta menor (en dic-2026 se veía ~$10 por consulta en el crédito, por el
 * precio de antes de enero y el descuento por lo repetido), se suben.
 */
export const TOPE_IA_MENSUAL: Record<PlanId, number> = {
  plus: 600,
  pro: 950,
  premium: 1850,
};

/**
 * Desde qué porcentaje del tope se marca "cerca" (lo ve SOLO el admin en el
 * back office: T-187, decisión del usuario: las dueñas no ven nada del tope).
 */
export const AVISO_TOPE_IA = 0.8;

export interface EstadoTopeIa {
  usadas: number;
  tope: number;
  /** Ya no quedan consultas este mes: el asistente atiende sin IA. */
  agotado: boolean;
  /** Pasó el 80 %: conviene avisar antes de que se acabe. */
  cerca: boolean;
}

export function estadoTopeIa(usadas: number, plan: PlanId): EstadoTopeIa {
  const tope = TOPE_IA_MENSUAL[plan];
  return { usadas, tope, agotado: usadas >= tope, cerca: usadas >= tope * AVISO_TOPE_IA };
}

/**
 * El primer día del mes en la zona del negocio ("2026-12-01"): desde ahí se
 * suman las consultas. En Colombia el 1 de enero empieza a las 7 p. m. del
 * 31 en UTC; sin la zona, el mes se cortaría 5 horas antes.
 */
export function inicioDeMes(now: Date, timeZone = "America/Bogota"): string {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const anio = partes.find((p) => p.type === "year")?.value;
  const mes = partes.find((p) => p.type === "month")?.value;
  return `${anio}-${mes}-01`;
}

/**
 * El estado del tope de un negocio para este mes. Si no se puede leer el
 * consumo (la base no responde), se sigue CON IA: un error de medición no
 * puede dejar a un cliente con respuestas peores. El costo de ese error es
 * acotado; el de cortarle la IA a un negocio que no llegó al tope, no.
 */
export async function consultarTopeIa(
  repo: AiUsageRepository,
  negocio: string,
  plan: PlanId,
  now: Date,
  timeZone?: string,
): Promise<EstadoTopeIa> {
  try {
    return estadoTopeIa(await repo.consultasDesde(negocio, inicioDeMes(now, timeZone)), plan);
  } catch (err) {
    console.error("[IA] no se pudo leer el consumo del mes; se sigue con IA:", err);
    return { usadas: 0, tope: TOPE_IA_MENSUAL[plan], agotado: false, cerca: false };
  }
}
