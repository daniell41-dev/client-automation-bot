/**
 * T-212: la ÚNICA forma de armar un mensaje para la dueña.
 *
 * Por qué existe: WhatsApp solo entrega texto libre a quien le escribió al
 * negocio en las últimas 24 horas; fuera de esa "ventana" hace falta una
 * plantilla aprobada por Meta. Antes, cada aviso se armaba por su lado y solo
 * el del pedido para aprobar traía los datos de la plantilla: los avisos
 * nuevos (consulta a la tienda, pasar a una persona, cierre de la tienda) salían
 * como texto libre y Meta no los entregaba si la dueña no había escrito ese
 * día. En la prueba real, el aviso de "no sé, lo consulto con la tienda" nunca
 * llegó.
 *
 * Ahora `OwnerNotifier.send` solo acepta un `AvisoDuena`, que SIEMPRE trae los
 * datos de la plantilla: un aviso nuevo que no pase por aquí no compila.
 */

import type { BusinessConfig, OutgoingMessage } from "@/core/types";

/** Un mensaje para la dueña con todo lo que hace falta para entregarlo con la ventana abierta o cerrada. */
export type AvisoDuena = OutgoingMessage & {
  plantilla: "aprobacion" | "aviso";
  plantillaParams: string[];
};

/**
 * Los parámetros de una plantilla de Meta no admiten saltos de línea ni
 * tabulaciones y tienen un largo máximo: el resumen va en una sola línea y corto.
 */
export function enUnaLinea(texto: string, max = 900): string {
  const t = texto.replace(/\s*\n+\s*/g, " · ").replace(/\t/g, " ").replace(/ {4,}/g, "   ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * Un aviso general (todo lo que no es un pedido para aprobar). `texto` es el
 * mensaje completo, que llega cuando la ventana está abierta; `resumen` es la
 * línea que va en la plantilla cuando está cerrada ("un cliente preguntó…").
 * `undefined` si el negocio no tiene número de Notificaciones.
 */
export function avisoDuena(config: BusinessConfig, texto: string, resumen: string): AvisoDuena | undefined {
  if (!config.notifyPhoneNumber) return undefined;
  return {
    to: config.notifyPhoneNumber,
    text: texto,
    plantilla: "aviso",
    plantillaParams: [enUnaLinea(config.name, 60), enUnaLinea(resumen)],
  };
}
