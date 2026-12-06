/**
 * T-199: el cliente preguntó algo que el asistente no sabe (la tela, una
 * medida, cuándo llega una referencia) y la IA declaró "consultar_tienda".
 *
 * Por qué existe: en la demo, sin descripción cargada, la IA afirmó que el jean
 * era "de tela rígida". Con una instrucción ("no inventes") no alcanzó: la IA
 * necesita una salida concreta para "no sé". Esa salida es decirle al cliente
 * que lo consulta y avisarle a la dueña, que responde a mano y, si es un dato
 * fijo, lo carga una vez para que el asistente lo sepa la próxima vez.
 */

import type { BusinessConfig, Lead } from "@/core/types";

/** El aviso a la dueña (por su número de Notificaciones). */
export function textoConsultaDuena(
  config: BusinessConfig,
  lead: Pick<Lead, "contact" | "name"> & Partial<Pick<Lead, "channel">>,
  pregunta: string,
): string {
  const numero = lead.contact.replace(/\D/g, "");
  // En Instagram el contacto es un id de Instagram, no un teléfono: no hay link de WhatsApp.
  const porWhatsapp = lead.channel !== "instagram" && numero.length >= 7;
  return [
    `❓ ${config.name}: un cliente preguntó algo que el asistente no sabe responder.`,
    `Cliente: ${lead.name ?? lead.contact}`,
    `Preguntó: «${pregunta.trim().slice(0, 200)}»`,
    porWhatsapp ? `Respóndale aquí: https://wa.me/${numero}` : "Respóndale desde la bandeja de Instagram del negocio.",
    "Si es un dato fijo (la tela, las medidas), agréguelo a la descripción del producto o a la información del negocio para que el asistente lo sepa la próxima vez.",
  ].join("\n");
}
