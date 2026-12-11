/**
 * T-233: la dueña le escribe a un cliente desde la app WhatsApp Business
 * (coexistencia de Meta: el mismo número en la app y en el asistente).
 *
 * Por qué pausar: si la dueña ya está atendiendo a ese cliente desde su
 * celular, el asistente no sabe lo que ella le dijo y responde encima — el
 * cliente recibe dos respuestas distintas en el mismo chat. Se reusa la pausa
 * de T-155 (`atencion_humana_desde`) en vez de inventar otra: el portal ya la
 * muestra en Conversaciones, la dueña ya sabe devolverle el chat al asistente
 * y vence sola a las 12 horas. Cada mensaje suyo la renueva, así que la pausa
 * dura mientras ella siga conversando.
 *
 * Por qué crear el lead si no existe: con coexistencia la dueña también le
 * escribe a gente que nunca le escribió al asistente (un proveedor, una
 * clienta de siempre). Si no se anota la pausa, cuando esa persona conteste
 * el asistente la saludaría como a un cliente nuevo en medio de la charla.
 *
 * Lo que ella escribió queda en el historial como turno del negocio: cuando
 * la pausa termine, el asistente tiene el contexto de lo que ya se dijo.
 */

import type { BusinessConfig, Lead } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import type { SessionRepository } from "@/core/storage/session-repository";
import { createLead } from "@/core/engine/responder";
import { esLaDuena } from "@/core/engine/telefono-duena";

export interface EcoParaRegistrar {
  /** El cliente al que le escribió la dueña. */
  para: string;
  texto: string;
  timestamp: string;
}

export type ResultadoEco = "pausado" | "ignorado";

export async function registrarEcoDeLaApp(
  eco: EcoParaRegistrar,
  config: BusinessConfig,
  repo: LeadRepository,
  now: Date,
  sessionRepo?: SessionRepository,
): Promise<ResultadoEco> {
  // Un mensaje de la dueña a su propio número de avisos no es una
  // conversación con un cliente: no hay nada que pausar.
  if (esLaDuena(eco.para, config.notifyPhoneNumber)) return "ignorado";

  const iso = now.toISOString();
  const existente = await repo.findByContact(config.slug, eco.para);
  const lead: Lead = existente
    ? { ...existente, atencionHumanaDesde: iso, updatedAt: iso }
    : {
        ...createLead(
          { channel: "whatsapp", businessSlug: config.slug, from: eco.para, text: "", timestamp: eco.timestamp },
          now,
        ),
        atencionHumanaDesde: iso,
      };
  await repo.save(lead);

  if (sessionRepo) {
    const session = await sessionRepo.getOrCreate(config.slug, eco.para, "whatsapp");
    session.history.push({ role: "assistant", text: eco.texto, timestamp: eco.timestamp });
    session.updatedAt = iso;
    await sessionRepo.save(session);
  }
  return "pausado";
}
