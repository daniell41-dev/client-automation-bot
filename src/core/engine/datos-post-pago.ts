/**
 * T-154: datos que el negocio necesita DESPUÉS de que se aprueba el pago.
 *
 * Caso real: una cuenta de streaming. Con el pago aprobado, la dueña tiene
 * que crearle el perfil al cliente, y para eso le pide el nombre del perfil
 * y un código de 4 dígitos. Antes lo hacía a mano por el chat.
 *
 * Las preguntas son las de la dueña, tal cual, y van una por una. Las lee el
 * código, no la IA: así un código que no son 4 números se vuelve a pedir en
 * vez de pasar, y la IA no puede improvisar preguntas. Al terminar, la dueña
 * recibe un aviso con todo junto.
 */

import type { BusinessConfig, Lead } from "@/core/types";

/**
 * Pasado este tiempo sin contestar, el siguiente mensaje sigue la
 * conversación normal: si no, un cliente que vuelve días después a pedir
 * otra cosa quedaría con su mensaje anotado como "nombre del perfil".
 */
const HORAS_PARA_CONTESTAR = 48;

/** Al aprobar el pago: deja anotado que se esperan los datos y devuelve la primera pregunta (o nada, si el negocio no pide). */
export function iniciarDatosPostPago(
  lead: Lead,
  config: Pick<BusinessConfig, "datosPostPago">,
  numeroPedido: number | undefined,
  ahora: Date,
): string | undefined {
  const preguntas = config.datosPostPago ?? [];
  if (preguntas.length === 0) return undefined;
  lead.datosPostPago = { ...(numeroPedido !== undefined && { pedido: numeroPedido }), desde: ahora.toISOString(), respuestas: [] };
  return preguntas[0].pregunta;
}

/** ¿El próximo mensaje del cliente es la respuesta a una de estas preguntas? */
export function esperandoDatosPostPago(lead: Lead | null, config: Pick<BusinessConfig, "datosPostPago">, ahora: Date): boolean {
  const datos = lead?.datosPostPago;
  const preguntas = config.datosPostPago ?? [];
  if (!datos || datos.respuestas.length >= preguntas.length) return false;
  return ahora.getTime() - new Date(datos.desde).getTime() <= HORAS_PARA_CONTESTAR * 3600_000;
}

export type ResultadoDatoPostPago =
  | { tipo: "siguiente" | "invalida"; texto: string }
  | { tipo: "completo"; texto: string; aviso: string };

/** Anota la respuesta del cliente a la pregunta en curso. Solo se llama si `esperandoDatosPostPago`. */
export function registrarDatoPostPago(
  lead: Lead,
  config: Pick<BusinessConfig, "datosPostPago" | "name">,
  texto: string,
): ResultadoDatoPostPago {
  const preguntas = config.datosPostPago ?? [];
  const datos = lead.datosPostPago!;
  const actual = preguntas[datos.respuestas.length];
  let valor = texto.trim().slice(0, 200);
  if (actual.codigo4) {
    // "el código es 4821" vale; "12345" no (no son 4 números, sino 5).
    const codigo = valor.match(/(?<!\d)\d{4}(?!\d)/)?.[0];
    if (!codigo) return { tipo: "invalida", texto: `Necesito un código de 4 números, por ejemplo 1234. ${actual.pregunta}` };
    valor = codigo;
  }
  if (!valor) return { tipo: "invalida", texto: actual.pregunta };

  datos.respuestas = [...datos.respuestas, valor];
  if (datos.respuestas.length < preguntas.length) {
    return { tipo: "siguiente", texto: preguntas[datos.respuestas.length].pregunta };
  }
  const quien = lead.name ?? lead.contact;
  const aviso = [
    `📲 ${config.name}: ${datos.pedido !== undefined ? `el pedido #${datos.pedido} de ${quien}` : quien} mandó sus datos:`,
    ...preguntas.map((p, i) => `• ${p.etiqueta}: ${datos.respuestas[i]}`),
  ].join("\n");
  return { tipo: "completo", texto: `¡Listo! Ya le pasé sus datos a ${config.name} 🙌`, aviso };
}
