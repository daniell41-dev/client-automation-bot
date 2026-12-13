/**
 * T-233: la dueña le escribe a un cliente desde la app WhatsApp Business
 * (coexistencia de Meta: el mismo número en la app y en el asistente).
 *
 * Por qué pausar: si la dueña ya está atendiendo a ese cliente desde su
 * celular, el asistente no sabe lo que ella le dijo y responde encima — el
 * cliente recibe dos respuestas distintas en el mismo chat. Se reusa la pausa
 * de T-155 (`atencion_humana_desde`) en vez de inventar otra: el portal ya la
 * muestra en Conversaciones y la dueña ya sabe devolverle el chat al asistente.
 *
 * T-240: la pausa es corta. Antes duraba 12 horas desde el último mensaje de
 * ella: si mandaba un "ya te confirmo" y se olvidaba, el cliente quedaba medio
 * día sin respuesta. Escribir desde la app no dice cuándo terminó, así que lo
 * único que se sabe es cuánto lleva sin escribir: la pausa vence a los
 * `relevoMinutos` (1 hora por defecto) del último mensaje suyo y, si el
 * cliente quedó esperando, el asistente le contesta (`relevo.ts`).
 *
 * Un eco nunca acorta una pausa larga: si ella tomó el chat en el portal o el
 * cliente pidió una persona, hubo una decisión explícita y siguen las 12 h.
 *
 * Por qué crear el lead si no existe: con coexistencia la dueña también le
 * escribe a gente que nunca le escribió al asistente (un proveedor, una
 * clienta de siempre). Si no se anota la pausa, cuando esa persona conteste
 * el asistente la saludaría como a un cliente nuevo en medio de la charla.
 * Ahí la pausa es de 12 horas: ella empezó esa charla y no es una venta que
 * el asistente deba retomar a la hora.
 *
 * Lo que ella escribió queda en el historial como turno del negocio: cuando
 * la pausa termine, el asistente tiene el contexto de lo que ya se dijo.
 */

import type { BusinessConfig, Lead } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import type { SessionRepository } from "@/core/storage/session-repository";
import { createLead } from "@/core/engine/responder";
import { esLaDuena } from "@/core/engine/telefono-duena";
import { HORAS_ATENCION_HUMANA, enAtencionHumana, esPausaDeLaApp } from "@/core/engine/atencion-humana";
import { RELEVO_MIN_DEFAULT } from "@/core/engine/relevo-opciones";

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
    ? { ...existente, ...pausaPorEco(existente, config, now), updatedAt: iso }
    : {
        ...createLead(
          { channel: "whatsapp", businessSlug: config.slug, from: eco.para, text: "", timestamp: eco.timestamp },
          now,
        ),
        atencionHumanaDesde: iso,
        atencionHumanaHasta: new Date(now.getTime() + HORAS_ATENCION_HUMANA * 3600_000).toISOString(),
      };
  await repo.save(lead);

  if (sessionRepo) {
    const session = await sessionRepo.getOrCreate(config.slug, eco.para, "whatsapp");
    // T-240: marcado como de ella, para que la IA no lo tome como algo que dijo
    // el asistente y respete lo que ella prometió.
    session.history.push({ role: "assistant", text: eco.texto, timestamp: eco.timestamp, autor: "duena" });
    session.updatedAt = iso;
    await sessionRepo.save(session);
  }
  return "pausado";
}

/**
 * T-240: la pausa que deja un mensaje de la dueña en un chat que ya existe.
 * - Pausa larga vigente (portal o "quiero una persona"): se renueva larga.
 * - Si no: corta, `relevoMinutos` desde ahora, sin acortar una corta que ya
 *   llegaba más lejos (la de 12 h de un chat que empezó ella).
 */
function pausaPorEco(lead: Lead, config: BusinessConfig, now: Date): Pick<Lead, "atencionHumanaDesde" | "atencionHumanaHasta"> {
  const iso = now.toISOString();
  const vigente = enAtencionHumana(lead, now);
  if (vigente && !esPausaDeLaApp(lead)) return { atencionHumanaDesde: iso, atencionHumanaHasta: undefined };
  const corta = now.getTime() + (config.relevoMinutos ?? RELEVO_MIN_DEFAULT) * 60_000;
  const anterior = vigente && lead.atencionHumanaHasta ? Date.parse(lead.atencionHumanaHasta) : 0;
  return { atencionHumanaDesde: iso, atencionHumanaHasta: new Date(Math.max(corta, anterior)).toISOString() };
}
