/**
 * T-221: fuera del horario de atención no se toman pedidos.
 *
 * En la revisión de los rubros (dic-2026), un restaurante que cierra a las
 * 10 p. m. tomó un pedido a las 11:30 p. m. y le pidió el pago al cliente sin
 * decirle que estaba cerrado. Decisión del usuario: cerrado, el asistente no
 * toma el pedido y dice a qué hora abre. Las preguntas (menú, precios) se
 * siguen respondiendo: lo que se frena es anotar, no conversar.
 */

import { segunTrato } from "@/core/ai/trato";
import { estadoAtencion } from "@/core/engine/horarios";
import { DEFAULT_TIMEZONE } from "@/core/timezone";
import type { BusinessConfig, Trato } from "@/core/types";

/** Cuándo abre ("mañana a las 11:00 a. m.") si el negocio no toma pedidos ahora; `null` si sí los toma. */
export function cerradoParaPedidos(config: Pick<BusinessConfig, "pedidos" | "horarios" | "timezone">, now: Date): string | null {
  if (!config.pedidos?.soloEnHorario) return null;
  const estado = estadoAtencion(config.horarios, now.toISOString(), config.timezone ?? DEFAULT_TIMEZONE);
  return estado.abierto ? null : estado.abre;
}

/** "En este momento estamos cerrados 🙏 Abrimos mañana a las 11:00 a. m. …" */
export function mensajeCerrado(abre: string, trato: Trato = "usted"): string {
  return segunTrato(
    trato,
    `En este momento estamos cerrados 🙏 Abrimos ${conPunto(abre)} A esa hora con gusto le tomamos el pedido.`,
    `En este momento estamos cerrados 🙏 Abrimos ${conPunto(abre)} A esa hora con gusto te tomamos el pedido.`,
  );
}

/** "a las 11:00 a. m." ya termina en punto: no se le pone otro ("a. m.."). */
export function conPunto(texto: string): string {
  return texto.endsWith(".") ? texto : `${texto}.`;
}
