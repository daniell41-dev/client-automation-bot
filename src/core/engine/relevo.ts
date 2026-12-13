/**
 * T-240: el asistente retoma un chat cuando la dueña deja de escribir.
 *
 * Con coexistencia, cada mensaje que la dueña escribe desde la app WhatsApp
 * Business pausa el chat por `relevoMinutos` (`eco-app.ts`). Mientras tanto, lo
 * que escribe el cliente se guarda sin respuesta: ella está ahí y lo ve en su
 * celular. Si la pausa vence y el último mensaje del chat sigue siendo del
 * cliente, ella no le contestó y el cliente quedó esperando. Sin esto, el
 * asistente solo volvía a responder cuando el cliente escribía OTRA vez: el
 * cliente se quedaba en visto aunque ya no hubiera nadie atendiendo.
 *
 * Esto decide A QUIÉN y CON QUÉ texto; contestarle es de la ruta del cron
 * (`/api/cron/seguimientos`, cada 15 minutos), que lo pasa por el mismo camino
 * que un mensaje recién llegado. Función pura: el reloj entra por parámetro.
 *
 * Las reglas, todas a propósito:
 * - Solo pausas de la app (`esPausaDeLaApp`). "Tomar chat" en el portal y
 *   "quiero una persona" son decisiones explícitas: al vencer no se retoma solo.
 * - Solo hasta `RELEVO_MAX_MIN` después de vencer la pausa. Si el cron estuvo
 *   caído, contestar algo de hace horas como si nada es peor que esperar a que
 *   el cliente vuelva a escribir.
 * - Solo si el asistente ya habló con ese contacto antes. Si la charla la
 *   empezó la dueña (un proveedor, una amiga), el asistente no entra solo.
 * - No se contesta un cierre ("gracias", "ok", 👍) ni algo que solo es una
 *   foto o un audio sin texto: no hay pregunta que responder, y contestar
 *   "¿en qué le ayudo?" a un "gracias" se nota a robot.
 */

import type { ConversationTurn, Lead } from "@/core/types";
import type { SessionRepository } from "@/core/storage/session-repository";
import { esPausaDeLaApp, finDeLaPausa } from "@/core/engine/atencion-humana";
import { foldAccents } from "@/core/engine/text-normalize";

/** Pasado esto desde que venció la pausa, ya no se contesta solo. */
export const RELEVO_MAX_MIN = 120;

/** Lo que el handle guarda en lugar de un mensaje sin texto durante la pausa. */
const SOLO_ADJUNTO = /^\[(?:foto|audio|video|documento|sticker|ubicación|contacto|mensaje)\]$/;

/**
 * Palabras que, solas o juntas, no piden respuesta: "ok gracias", "listo, mil
 * gracias 🙏", "dale perfecto". "Sí" y "claro" NO están: suelen contestar
 * una pregunta de la dueña ("¿se la aparto?") y ahí sí hay que seguir.
 * Ante la duda se calla: si el cliente quería algo, vuelve a escribir y, con la
 * pausa ya vencida, se le contesta al momento.
 */
const PALABRAS_DE_CIERRE = new Set([
  "gracias", "muchas", "mil", "muchisimas", "ok", "oka", "okey", "okay", "okis", "listo", "listos",
  "dale", "perfecto", "bueno", "vale", "genial", "super", "chevere", "entendido", "bien", "muy",
  "amable", "chao", "bye", "igualmente", "a", "la", "orden", "con", "gusto", "hasta", "luego",
]);

/** ¿Es un mensaje que no pide respuesta? Sin emojis ni signos, solo palabras de cierre. */
export function esCierre(texto: string): boolean {
  const palabras = foldAccents(texto.toLowerCase())
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  // Solo emojis o signos ("👍", "🙏🙏", "!!"): tampoco pide respuesta.
  return palabras.every((p) => PALABRAS_DE_CIERRE.has(p));
}

export interface RelevoPendiente {
  /** Lo que escribió el cliente durante la pausa, en un solo mensaje. */
  texto: string;
  /** Hora del último mensaje del cliente sin respuesta. */
  timestamp: string;
  /** Cuántos turnos del final del historial son ese texto (la ruta los reemplaza por uno). */
  turnos: number;
}

/**
 * ¿Hay que retomar este chat ya? Devuelve lo que el cliente dejó sin
 * respuesta, o `null` si no corresponde (ver las reglas arriba).
 */
export function relevoPendiente(lead: Lead, history: ConversationTurn[], now: Date): RelevoPendiente | null {
  if (!esPausaDeLaApp(lead)) return null;
  const fin = finDeLaPausa(lead);
  if (fin === null) return null;
  const desdeQueVencio = now.getTime() - fin;
  if (desdeQueVencio < 0 || desdeQueVencio > RELEVO_MAX_MIN * 60_000) return null;

  // Los mensajes del cliente al final del historial, después de lo último
  // que dijo el negocio (ella o el asistente).
  let i = history.length;
  while (i > 0 && history[i - 1].role === "user") i--;
  const pendientes = history.slice(i);
  if (pendientes.length === 0) return null;

  if (!history.some((t) => t.role === "assistant" && t.autor !== "duena")) return null;

  const conTexto = pendientes.map((t) => t.text.trim()).filter((t) => t && !SOLO_ADJUNTO.test(t));
  if (conTexto.length === 0) return null;
  const texto = conTexto.join("\n");
  if (esCierre(texto)) return null;

  return { texto, timestamp: pendientes.at(-1)!.timestamp, turnos: pendientes.length };
}

/**
 * Id del mensaje que arma la ruta para contestar: el mismo para el mismo
 * pendiente, así la deduplicación del webhook evita contestarlo dos veces si
 * el cron se pisa con otra corrida.
 */
export function idDeRelevo(lead: Pick<Lead, "id">, pendiente: Pick<RelevoPendiente, "timestamp">): string {
  return `relevo:${lead.id}:${pendiente.timestamp}`;
}

/**
 * Recorre los leads de un negocio y retoma los chats que quedaron esperando.
 * `contestar` es el adaptador (la ruta del cron): pasa el texto por el mismo
 * camino que un mensaje nuevo. Devuelve cuántos se retomaron.
 *
 * Antes de contestar se sacan del historial los mensajes sueltos del cliente:
 * el camino normal los vuelve a anotar como un solo mensaje, y si quedaran
 * los dos la IA vería cada pregunta repetida.
 */
export async function retomarChats(
  leads: Lead[],
  sesiones: SessionRepository,
  now: Date,
  contestar: (lead: Lead, pendiente: RelevoPendiente) => Promise<void>,
  /** Tope por corrida: el cron tiene 60 s y cada respuesta puede llamar a la IA. */
  maximo = 5,
): Promise<number> {
  let retomados = 0;
  for (const lead of leads) {
    if (retomados >= maximo) break;
    // Filtro barato antes de leer la sesión: la mayoría de los leads no tiene pausa de la app.
    if (!esPausaDeLaApp(lead)) continue;
    const sesion = await sesiones.getOrCreate(lead.businessSlug, lead.contact, lead.channel);
    const pendiente = relevoPendiente(lead, sesion.history, now);
    if (!pendiente) continue;
    sesion.history = sesion.history.slice(0, sesion.history.length - pendiente.turnos);
    await sesiones.save(sesion);
    await contestar(lead, pendiente);
    retomados++;
  }
  return retomados;
}
