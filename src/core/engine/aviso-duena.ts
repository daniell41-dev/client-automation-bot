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
 *
 * Forma de la plantilla (tres datos con etiqueta, como la de aprobación que
 * Meta ya aprobó como Servicio):
 *
 *   Un cliente de {{1}} necesita su atención.
 *   Cliente: {{2}}
 *   Motivo: {{3}}
 *
 * Una primera versión era "tiene un aviso: {{2}}" con un texto libre adentro y
 * Meta la clasificaba como Marketing: no podía comprobar que fuera una
 * notificación de un pedido. Además el cliente va SIEMPRE con su número: la
 * plantilla tiene que bastarle a la dueña para escribirle, porque responderla
 * no le reenvía el aviso completo.
 */

import type { BusinessConfig, Lead, OutgoingMessage } from "@/core/types";

/** Un mensaje para la dueña con todo lo que hace falta para entregarlo con la ventana abierta o cerrada. */
export type AvisoDuena = OutgoingMessage & {
  plantilla: "aprobacion" | "aviso";
  plantillaParams: string[];
};

/** Lo que hace falta del cliente para nombrarlo en el aviso. */
export type ClienteAviso = Pick<Lead, "contact"> & Partial<Pick<Lead, "name" | "channel">>;

/**
 * Los parámetros de una plantilla de Meta no admiten saltos de línea ni
 * tabulaciones y tienen un largo máximo: el resumen va en una sola línea y corto.
 */
export function enUnaLinea(texto: string, max = 900): string {
  const t = texto.replace(/\s*\n+\s*/g, " · ").replace(/\t/g, " ").replace(/ {4,}/g, "   ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * "Laura Pérez · 573001234567": nombre y número, para que la dueña pueda
 * escribirle desde la notificación misma. En Instagram el contacto es un id
 * interno, no un teléfono: mostrarlo solo confundiría.
 */
export function clienteParaAviso(cliente: ClienteAviso): string {
  const nombre = cliente.name?.trim();
  if (cliente.channel === "instagram") return nombre ? `${nombre} (por Instagram)` : "un cliente de Instagram";
  const numero = cliente.contact.replace(/\D/g, "");
  const contacto = numero.length >= 7 ? numero : cliente.contact;
  return nombre ? `${nombre} · ${contacto}` : contacto;
}

/** Los tres datos de la plantilla general: negocio, cliente y motivo, cada uno en una línea y corto. */
export function parametrosAviso(config: BusinessConfig, cliente: ClienteAviso, motivo: string): string[] {
  return [enUnaLinea(config.name, 60), enUnaLinea(clienteParaAviso(cliente), 120), enUnaLinea(motivo, 500)];
}

/**
 * Un aviso general (todo lo que no es un pedido para aprobar). `texto` es el
 * mensaje completo, que llega cuando la ventana está abierta; `cliente` y
 * `motivo` van en la plantilla cuando está cerrada. `undefined` si el negocio
 * no tiene número de Notificaciones.
 */
export function avisoDuena(
  config: BusinessConfig,
  texto: string,
  cliente: ClienteAviso,
  motivo: string,
): AvisoDuena | undefined {
  if (!config.notifyPhoneNumber) return undefined;
  return {
    to: config.notifyPhoneNumber,
    text: texto,
    plantilla: "aviso",
    plantillaParams: parametrosAviso(config, cliente, motivo),
  };
}
