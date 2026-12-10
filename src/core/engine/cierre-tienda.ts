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

/**
 * T-232: ¿ya le llegó al cliente el mensaje de cierre de la dueña en esta
 * conversación? Se busca el pedazo fijo más largo de la plantilla (lo que no
 * es `{producto}`) en lo que dijo el asistente. Sin esto el sistema no sabe si
 * la IA está pidiendo los datos por primera vez o pidiendo uno que faltó.
 */
export function yaSeMandoMensajeCierre(config: BusinessConfig, textosAsistente: string[]): boolean {
  const plantilla = config.pedidos?.mensajeCierre?.trim() ?? "";
  const fijo = plantilla
    .split("{producto}")
    .map((p) => p.trim())
    .sort((a, b) => b.length - a.length)[0]
    ?.slice(0, 40);
  if (!fijo) return false;
  return textosAsistente.some((t) => t.includes(fijo));
}

/** Palabras con que se piden los datos de cierre: nombre, teléfono, dirección, ciudad o forma de pago. */
const PIDE_DATO =
  /\b(nombre|tel[eé]fono|celular|n[uú]mero de contacto|direcci[oó]n|ciudad|forma de pago|formas de pago|m[eé]todo de pago|medio de pago|c[oó]mo (deseas?|quieres?|prefieres?|va a|vas a) pagar)\b/i;

/**
 * T-232: la IA dice que ya le pasó el pedido a la asesora ("Ya le paso tu
 * pedido a la asesora… ¡Gracias por tu compra!") cuando el cliente solo dio su
 * nombre. Eso solo es verdad cuando el sistema de verdad pasa el pedido (con
 * los datos completos); antes, al cliente le queda la idea de que ya compró.
 */
const AFIRMA_PASO =
  /\b(le|te|les) (paso|pasamos|pas[eé]|envi[oó]|enviamos|mando|mandamos) (su|tu) pedido\b|\bgracias por (su|tu) compra\b|\b(su|tu) pedido (ya )?(qued[oó]|est[aá]) (listo|confirmado|registrado)\b/i;

/** ¿La IA dice que el pedido ya pasó a la tienda? */
export function afirmaQuePasoElPedido(texto: string): boolean {
  return AFIRMA_PASO.test(texto);
}

/** Las frases de un texto; una pregunta empieza en su "¿" aunque antes no haya punto ("…c/u 👖✨ ¿Aceptas…?"), salvo que venga pegada con coma ("Para completar tus datos, ¿me…?"). */
const frases = (texto: string) => texto.split(/(?<=[.!?…])\s+|(?<![,:;])\s+(?=¿)/);

/** "regálame la dirección", "me compartes tu teléfono": pedir sin signo de pregunta. */
const PIDE_IMPERATIVO =
  /\b(reg[aá]lame|env[ií]ame|m[aá]ndame|d[aá]me|comp[aá]rteme|ind[ií]came|escr[ií]beme|conf[ií]rmame|me (das|regalas|env[ií]as|mandas|compartes|confirmas|indicas|escribes))\b/i;

/**
 * T-232: la IA pidió por su cuenta un dato de cierre ("¿A qué nombre te
 * anotamos el pedido?"). En el ensayo de la demo pasó así: no declaró
 * `pedir_datos_cierre`, preguntó el nombre, después la dirección, después el
 * teléfono y la forma de pago, y el mensaje de la dueña nunca salió. Devuelve
 * el texto sin esas preguntas (lo demás, como "ya te agrego las 10", sigue
 * valiendo) o `null` si no pidió ningún dato.
 */
export function sinPreguntasDeDatos(texto: string): string | null {
  const partes = frases(texto);
  let pidio = false;
  const quedan: string[] = [];
  for (const parte of partes) {
    if ((/[?¿]/.test(parte) || PIDE_IMPERATIVO.test(parte)) && PIDE_DATO.test(parte)) {
      pidio = true;
      continue;
    }
    // Un emoji suelto después de la pregunta quitada ("…el pedido? 😊") se va con ella.
    if (pidio && !/[\p{L}\p{N}]/u.test(parte)) continue;
    quedan.push(parte);
  }
  return pidio ? quedan.join(" ").trim() : null;
}

/**
 * T-232: el texto de la IA sin ninguna pregunta (ni "regálame tu dirección"), para ir antes del mensaje de
 * cierre. Ese mensaje ya es la pregunta; en el ensayo la IA agregaba otra
 * ("¿Aceptas que te enviemos el total con los datos de pago?") y el cliente
 * quedaba con dos preguntas distintas en el mismo mensaje.
 */
export function sinPreguntas(texto: string): string {
  const quedan: string[] = [];
  let quito = false;
  for (const parte of frases(texto)) {
    if (/[?¿]/.test(parte) || (PIDE_IMPERATIVO.test(parte) && PIDE_DATO.test(parte)) || AFIRMA_PASO.test(parte)) {
      quito = true;
      continue;
    }
    if (quito && !/[\p{L}\p{N}]/u.test(parte)) continue;
    quito = false;
    quedan.push(parte);
  }
  return quedan.join(" ").trim();
}

/** T-232: lo que dijo la IA (sin sus preguntas) y debajo el mensaje de cierre de la dueña. */
export function conMensajeDeCierre(textoIA: string, config: BusinessConfig, items: CartItem[]): string {
  const antes = sinPreguntas(textoIA);
  return `${antes ? `${antes}\n\n` : ""}${mensajeDeCierre(config, items)}`;
}
