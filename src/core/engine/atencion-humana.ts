/**
 * T-155: el cliente pide hablar con una persona.
 *
 * Antes el asistente seguía respondiendo como si nada: el cliente que ya no
 * quería hablar con él se iba. Ahora se le avisa a la dueña con el link para
 * escribirle y el asistente se calla SOLO en esa conversación (el resto de
 * clientes sigue atendido).
 *
 * Por qué callarse y no seguir en paralelo: la dueña le escribe desde su
 * propio WhatsApp y el asistente no ve lo que ella dice. Si el asistente
 * siguiera, el cliente recibiría dos respuestas distintas. (Con coexistencia,
 * T-233, Meta sí manda un eco de lo que ella escribe desde la app WhatsApp
 * Business del negocio, y ese eco activa esta misma pausa: ver `eco-app.ts`.)
 *
 * La pausa vence sola a las 12 horas: si la dueña olvida reactivarlo, ese
 * cliente no debe quedar sin atención para siempre.
 */

import type { BusinessConfig, Lead } from "@/core/types";
import { segunTrato, tratoDe } from "@/core/ai/trato";

export const HORAS_ATENCION_HUMANA = 12;

const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** A quién puede pedir: una persona, la dueña, un asesor… */
const ALGUIEN =
  "(?:una persona|alguien(?: real)?|un humano|una humana|un ser humano|un asesor(?:a)?|una asesora|un agente|la duena|el dueno|el encargado|la encargada|el administrador|la administradora|un empleado|una empleada|el jefe|la jefa)";

const PATRONES = [
  // "hablar con una persona", "me comunica con un asesor", "pásame con la dueña"
  new RegExp(`\\b(?:hablar|comunicar|comunicarme|comunica|comunique|contactar|pasar|pasame|paseme|pasen|comuniqueme)\\b[^.?!]{0,25}\\bcon ${ALGUIEN}`),
  // "quiero un humano", "necesito una persona real"
  /\b(?:quiero|necesito|prefiero)\b[^.?!]{0,15}\b(?:un humano|una persona real|alguien real|un ser humano)\b/,
  // "no quiero hablar con un bot / robot / máquina"
  /\bno quiero (?:hablar|chatear|escribir)(?:le)? con (?:un|una|el|la)? ?(?:bot|robot|maquina|asistente virtual|ia|inteligencia artificial)\b/,
];

export function pideHablarConPersona(texto: string): boolean {
  const t = normalizar(texto);
  return PATRONES.some((p) => p.test(t));
}

type Pausa = Pick<Lead, "atencionHumanaDesde" | "atencionHumanaHasta">;

/**
 * T-240: el fin de la pausa, en milisegundos, o `null` si no hay pausa.
 *
 * Hay dos clases de pausa y por eso dos columnas:
 * - Larga (sin `hasta`): la dueña tomó el chat en el portal o el cliente
 *   pidió una persona. Hubo una decisión explícita, así que dura 12 horas.
 * - Corta (con `hasta`): la dueña le escribió desde la app WhatsApp Business.
 *   Escribir no dice cuándo termina, así que vence sola cuando ella deja de
 *   escribir un rato (`relevoMinutos`) y el asistente retoma (`relevo.ts`).
 *
 * Un `hasta` anterior al `desde` es de una pausa corta vieja que ya venció:
 * el lead se guarda sin mandar `null` en esa columna (así un despliegue que
 * llega antes que la migración no rompe ningún guardado), y una pausa larga
 * nueva no debe heredar ese vencimiento.
 */
export function finDeLaPausa(lead: Pausa | null): number | null {
  if (!lead) return null;
  const desde = lead.atencionHumanaDesde ? Date.parse(lead.atencionHumanaDesde) : Number.NaN;
  const hasta = lead.atencionHumanaHasta ? Date.parse(lead.atencionHumanaHasta) : Number.NaN;
  if (!Number.isNaN(hasta) && (Number.isNaN(desde) || hasta >= desde)) return hasta;
  if (!Number.isNaN(desde)) return desde + HORAS_ATENCION_HUMANA * 60 * 60 * 1000;
  return null;
}

export function enAtencionHumana(lead: Pausa | null, now: Date): boolean {
  const fin = finDeLaPausa(lead);
  return fin !== null && now.getTime() < fin;
}

/**
 * T-240: la pausa vigente es corta, de cuando la dueña escribe desde la app.
 * El Inicio del portal no la lista como "cliente que pidió una persona": la
 * que está atendiendo es ella misma.
 */
export function esPausaDeLaApp(lead: Pausa | null): boolean {
  if (!lead?.atencionHumanaHasta) return false;
  const hasta = Date.parse(lead.atencionHumanaHasta);
  const desde = lead.atencionHumanaDesde ? Date.parse(lead.atencionHumanaDesde) : Number.NaN;
  return !Number.isNaN(hasta) && (Number.isNaN(desde) || hasta >= desde);
}

/**
 * T-240: una pausa ya vencida se olvida en memoria antes de seguir con el
 * turno. Si no, el guardado del lead al final del turno (que tarda lo que
 * tarda la IA) escribe de vuelta las fechas viejas y pisa una pausa nueva que
 * la dueña haya puesto mientras tanto desde la app: el asistente le
 * contestaría encima justo cuando ella empezó a escribir.
 */
export function olvidarPausaVencida(lead: Lead | null, now: Date): void {
  if (!lead || enAtencionHumana(lead, now)) return;
  delete lead.atencionHumanaDesde;
  delete lead.atencionHumanaHasta;
}

/**
 * T-240: la pausa empezó DESPUÉS de `inicioTurno`: la dueña escribió desde la
 * app mientras la IA pensaba la respuesta. La ruta lo mira antes de enviar
 * para no mandarle al cliente una segunda respuesta encima de la de ella. La
 * pausa que pone el propio turno (el cliente pidió una persona) tiene
 * `desde === inicioTurno` y no cuenta.
 */
export function pausaNuevaDuranteElTurno(lead: Pausa | null, inicioTurno: Date, now: Date): boolean {
  if (!lead?.atencionHumanaDesde || !enAtencionHumana(lead, now)) return false;
  return Date.parse(lead.atencionHumanaDesde) > inicioTurno.getTime();
}

/** Lo que lee el cliente. No promete una hora: la dueña puede estar ocupada. */
export function mensajeAlCliente(config: BusinessConfig): string {
  // T-206: en el trato que eligió el negocio.
  return segunTrato(
    tratoDe(config),
    `Claro, ya le aviso al equipo de ${config.name} 🙌 En breve le escribe una persona por aquí o desde su WhatsApp.`,
    `Claro, ya le aviso al equipo de ${config.name} 🙌 En breve te escribe una persona por aquí o desde su WhatsApp.`,
  );
}

/** El aviso para la dueña: quién, qué dijo y el link para escribirle de una. */
export function textoAvisoDuena(
  config: BusinessConfig,
  lead: Pick<Lead, "contact" | "name"> & Partial<Pick<Lead, "channel">>,
  mensaje: string,
): string {
  const numero = lead.contact.replace(/\D/g, "");
  // En Instagram el contacto es un id de Instagram, no un teléfono: no hay link de WhatsApp.
  const porWhatsapp = lead.channel !== "instagram" && numero.length >= 7;
  return [
    `🙋 ${config.name}: un cliente quiere hablar con una persona.`,
    `Cliente: ${lead.name ?? lead.contact}`,
    `Dijo: «${mensaje.trim().slice(0, 200)}»`,
    porWhatsapp ? `Escríbale aquí: https://wa.me/${numero}` : "Respóndale desde la bandeja de Instagram del negocio.",
    `El asistente no le responde a este cliente por ${HORAS_ATENCION_HUMANA} horas, o hasta que lo reactive en Conversaciones del portal.`,
  ].join("\n");
}

/**
 * Desde cuándo una pausa puede seguir vigente: lo que el portal filtra en la
 * base. Vale para las dos clases: la corta nunca dura más de 12 horas
 * (`OPCIONES_RELEVO_MIN`), así que es un filtro amplio; el fino lo hace
 * `enAtencionHumana` con las dos fechas.
 */
export function inicioPausasVigentes(now: Date): string {
  return new Date(now.getTime() - HORAS_ATENCION_HUMANA * 60 * 60 * 1000).toISOString();
}
