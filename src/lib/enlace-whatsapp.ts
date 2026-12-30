/**
 * T-80: enlaces de la landing hacia el WhatsApp de ventas de Aurela.
 *
 * Cada botón precarga un mensaje distinto. Así, cuando alguien escribe, se
 * sabe desde qué parte de la página llegó (el hero, la sección de precio, la
 * barra del celular o el cierre) sin instalar analítica ni cookies.
 *
 * Pura y sin `process.env`: el número entra por parámetro (lo pone
 * `landing-config.ts`), así se testea sin tocar variables de entorno.
 */

import { limpiarTelefono, tieneCodigoDePais } from "@/core/engine/telefono-duena";
import { textos } from "@/textos";

// T-138: los textos viven en es.json; las claves de origen ("barra-movil") se
// quedan acá porque son las que usan los componentes y los tests.
const tw = textos.landing.whatsapp;

export const MENSAJES_WHATSAPP = {
  hero: tw.mensajes.hero,
  precios: tw.mensajes.precios,
  "barra-movil": tw.mensajes.barraMovil,
  cierre: tw.mensajes.cierre,
  // T-83: el botón de la sección del comprobante anotado.
  comprobante: tw.mensajes.comprobante,
} as const;

export type OrigenWhatsApp = keyof typeof MENSAJES_WHATSAPP;

/**
 * El texto de cada botón. Antes todos decían "Escríbanos por WhatsApp" y se
 * leía repetido; ahora cada uno dice qué va a pasar según la sección, en la
 * línea del mensaje que precarga. Solo la barra fija del celular queda
 * genérica, porque acompaña toda la página. Cortos: caben en una línea a 320 px.
 */
export const ETIQUETAS_WHATSAPP: Record<OrigenWhatsApp, string> = {
  hero: tw.etiquetas.hero,
  precios: tw.etiquetas.precios,
  "barra-movil": tw.etiquetas.barraMovil,
  cierre: tw.etiquetas.cierre,
  comprobante: tw.etiquetas.comprobante,
};

/**
 * Sin número válido el botón no puede quedar muerto ni abrir un chat ajeno.
 * T-192: antes llevaba a /demo; con la demo apagada, al inicio de la página.
 */
const SIN_NUMERO = "/";

/**
 * `https://wa.me/<número>?text=<mensaje>` para el botón `origen`, o `/` si el
 * número no está configurado o no trae el código del país.
 *
 * Antes solo se aceptaba 57 + 10 dígitos: con un número de ventas de otro país
 * (p. ej. uno venezolano, 58…) todos los botones de la landing llevaban al
 * inicio sin ningún aviso y nadie podía escribir. Ahora vale cualquier número
 * completo, con el mismo criterio que el número de avisos de la dueña (T-236).
 * Sin código del país sigue sin valer: wa.me no adivina el país y
 * "3001234567" abriría el chat de otra persona o ninguno.
 */
export function enlaceWhatsApp(origen: OrigenWhatsApp, numero: string | undefined): string {
  const limpio = limpiarTelefono(numero);
  if (!limpio || !tieneCodigoDePais(limpio)) return SIN_NUMERO;
  return `https://wa.me/${limpio}?text=${encodeURIComponent(MENSAJES_WHATSAPP[origen])}`;
}

/** Enlace al Instagram de Aurela a partir del usuario (con o sin @) o de la URL; `null` si no hay. */
export function enlaceInstagram(valor: string | undefined): string | null {
  const limpio = (valor ?? "").trim();
  if (!limpio) return null;
  if (/^https?:\/\//i.test(limpio)) return limpio;
  return `https://www.instagram.com/${limpio.replace(/^@/, "")}`;
}
