/**
 * T-205: el cierre de venta "a la manera de la tienda".
 *
 * En el chat real de la tienda de jeans, cuando la clienta ya eligió, la
 * asesora le manda UN mensaje pidiendo nombre, teléfono, dirección y forma de
 * pago (contraentrega, anticipado, Addi, Sistecrédito) y, con los datos, ella
 * cotiza el envío y manda la guía a mano. El cierre de siempre del asistente
 * (resumen con total, "¿confirma?", comprobante de transferencia) no sirve
 * ahí: casi todo es contraentrega y el envío se cotiza por ciudad.
 *
 * Decisión de los socios: el asistente manda el mensaje que escribió la dueña
 * y, con los datos, le avisa por WhatsApp. No se crea pedido en el portal ni
 * se guardan el teléfono ni la forma de pago (solo van en el aviso).
 */

import type { BusinessConfig, CartItem, Lead, Service, Trato } from "@/core/types";
import { segunTrato } from "@/core/ai/trato";
import { formatoPrecio } from "@/core/moneda";

/** Lo que el cliente mandó para cerrar (la IA lo lee de su mensaje). */
export interface DatosCierre {
  nombre?: string;
  telefono?: string;
  direccion?: string;
  formaPago?: string;
  /**
   * T-223: el mensaje del cliente tal cual, cuando lo recibió el motor sin IA.
   * Sin IA no se puede separar con seguridad el teléfono de la dirección en un
   * texto libre; mejor pasarle a la dueña lo que escribió que un dato mal puesto.
   */
  texto?: string;
}

/** T-214/T-223: lo que se le responde al cliente cuando ya mandó sus datos de cierre. */
export const RESPUESTA_CIERRE_RECIBIDO = "¡Gracias! Ya le paso su pedido a la asesora para cotizar el envío y despacharlo 🙌";
export const RESPUESTA_CIERRE_RECIBIDO_TU = "¡Gracias! Ya le paso tu pedido a la asesora para cotizar el envío y despacharlo 🙌";

/**
 * T-223: ¿el mensaje parece traer los datos de cierre (y no un "ok" o un
 * "ya se los mando")? Sin IA no se puede entender el texto; se pide algo con
 * cuerpo: un número de teléfono, o al menos varias palabras.
 */
export function pareceDatosDeCierre(texto: string): boolean {
  const t = texto.trim();
  if (/\d[\d\s-]{6,}\d/.test(t)) return true;
  return t.split(/\s+/).filter((p) => p.length > 1).length >= 6;
}

/** T-223: si el cliente contestó algo que no parecen sus datos, se le recuerda qué mandar. */
export function recordatorioDatosCierre(trato: Trato = "usted"): string {
  return segunTrato(
    trato,
    "Para gestionar su pedido, envíeme en un solo mensaje su nombre completo, teléfono, dirección de entrega y forma de pago 🙏",
    "Para gestionar tu pedido, envíame en un solo mensaje tu nombre completo, teléfono, dirección de entrega y forma de pago 🙏",
  );
}

/** "la bermuda Baggy Azul Hielo Ref R0139 (talla 12)" — cómo se nombra el carrito en el mensaje de la dueña. */
export function describirCarrito(items: CartItem[], services: Service[]): string {
  const partes = items.map((i) => {
    const nombre = services.find((s) => s.id === i.serviceId)?.name ?? i.serviceId;
    const cantidad = i.cantidad > 1 ? `${i.cantidad} ` : "";
    return `${cantidad}${nombre}${i.variante ? ` (talla ${i.variante})` : ""}`;
  });
  return partes.length <= 1 ? (partes[0] ?? "su pedido") : `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}`;
}

/**
 * El mensaje de cierre de la dueña, con `{producto}` cambiado por lo que eligió
 * el cliente. Si la dueña no puso `{producto}`, va tal cual: es su texto.
 */
export function mensajeDeCierre(config: BusinessConfig, items: CartItem[]): string {
  const plantilla = config.pedidos?.mensajeCierre?.trim() ?? "";
  return plantilla.replaceAll("{producto}", describirCarrito(items, config.services));
}

/** ¿Ya están los datos para pasarle el pedido a la dueña? El teléfono puede faltar: es el del chat. */
export function datosCompletos(d: DatosCierre): boolean {
  return Boolean(d.nombre?.trim() && d.direccion?.trim() && d.formaPago?.trim());
}

/** "1× Bermuda Baggy (talla 12) — $ 75.000": cada línea del carrito con su precio. */
function lineasDelPedido(config: BusinessConfig, items: CartItem[]): string[] {
  return items.map((i) => {
    const s = config.services.find((x) => x.id === i.serviceId);
    const precio = s ? ` — ${formatoPrecio(s.price * i.cantidad, config.currency, config.locale)}` : "";
    return `${i.cantidad}× ${s?.name ?? i.serviceId}${i.variante ? ` (talla ${i.variante})` : ""}${precio}`;
  });
}

/**
 * T-215: el "Motivo" de la plantilla cuando la ventana de la dueña está
 * cerrada. Antes decía solo "quiere comprar y ya mandó sus datos para el
 * envío": la dueña no sabía qué producto ni a dónde mandarlo sin abrir el
 * portal, y en este cierre no se guarda pedido (decisión de los socios), así
 * que tenía que buscarlo en la conversación. Ahora trae lo mismo que el aviso
 * completo, en una línea (la plantilla no admite saltos de línea).
 */
export function motivoCierreDuena(config: BusinessConfig, items: CartItem[], datos: DatosCierre): string {
  return [
    `quiere comprar ${lineasDelPedido(config, items).join(", ")}`,
    datos.texto?.trim() && `Datos: ${datos.texto.trim()}`,
    datos.direccion?.trim() && `Dirección: ${datos.direccion.trim()}`,
    datos.formaPago?.trim() && `Pago: ${datos.formaPago.trim()}`,
    datos.telefono?.trim() && `Tel: ${datos.telefono.trim()}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** El aviso a la dueña: qué eligió, a qué precio, y los datos del cliente para despachar. */
export function textoCierreDuena(
  config: BusinessConfig,
  lead: Pick<Lead, "contact" | "items"> & Partial<Pick<Lead, "channel">>,
  datos: DatosCierre,
): string {
  const numero = lead.contact.replace(/\D/g, "");
  const porWhatsapp = lead.channel !== "instagram" && numero.length >= 7;
  const lineas = lineasDelPedido(config, lead.items ?? []).map((l) => `• ${l}`);
  // T-223: sin IA llegan los datos como los escribió el cliente, sin separar.
  const datosDelCliente = datos.texto?.trim()
    ? [`Nombre: ${datos.nombre?.trim() ?? "—"}`, `Datos que mandó: «${datos.texto.trim()}»`]
    : [
        `Nombre: ${datos.nombre?.trim() ?? "—"}`,
        `Teléfono: ${datos.telefono?.trim() || (porWhatsapp ? numero : lead.contact)}`,
        `Dirección: ${datos.direccion?.trim() ?? "—"}`,
        `Forma de pago: ${datos.formaPago?.trim() ?? "—"}`,
      ];
  return [
    `🛍️ ${config.name}: un cliente quiere comprar y ya mandó sus datos.`,
    ...lineas,
    ...datosDelCliente,
    porWhatsapp ? `Escríbale aquí: https://wa.me/${numero}` : "Respóndale desde la bandeja de Instagram del negocio.",
    "Cotice el envío y confirme el pedido con el cliente. El asistente no le responde por unas horas, o hasta que lo reactive en Conversaciones.",
  ].join("\n");
}
