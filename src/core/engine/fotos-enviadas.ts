/**
 * T-203 (parte 4): entender "talla 12 de esta" cuando el cliente responde
 * citando una foto de producto que mandó el asistente.
 *
 * WhatsApp solo dice a qué mensaje responde (`context.id`), no qué había en
 * él. Por eso, cuando se manda una foto, su id queda anotado como un turno
 * del historial de la conversación ("[foto] Bermuda R0139 — $ 75.000"), que
 * ya se guarda: no hace falta otra tabla. De paso, la IA ve en el historial
 * qué fotos le mostró.
 *
 * Límite conocido: el historial guarda los últimos 10 turnos. Una respuesta a
 * una foto más vieja que eso ya no se reconoce; el asistente pregunta, como
 * antes de esta tarea.
 */

import type { SessionRepository } from "@/core/storage/session-repository";
import type { ConversationTurn, IncomingMessage } from "@/core/types";

/**
 * Anota el id de las fotos ya enviadas en la conversación del cliente. La
 * respuesta del asistente ya dejó un turno "[foto] …" por cada una (sin id):
 * se le pone el id a ese turno, así la foto no ocupa dos lugares del
 * historial. Si no está (otro camino), se agrega.
 */
export async function anotarFotos(
  sessionRepo: SessionRepository,
  message: Pick<IncomingMessage, "businessSlug" | "from" | "channel">,
  fotos: ConversationTurn[],
): Promise<void> {
  const session = await sessionRepo.getOrCreate(message.businessSlug, message.from, message.channel);
  for (const foto of fotos) {
    const pendiente = [...session.history].reverse().find((t) => t.servicioFoto === foto.servicioFoto && !t.fotoId);
    if (pendiente) pendiente.fotoId = foto.fotoId;
    else session.history.push(foto);
  }
  await sessionRepo.save(session);
}

/** El producto de la foto que el cliente está citando, si es una que mandó el asistente. */
export function productoCitado(history: ConversationTurn[], respondeA: string | undefined): string | undefined {
  if (!respondeA) return undefined;
  return history.find((t) => t.fotoId === respondeA)?.servicioFoto;
}
