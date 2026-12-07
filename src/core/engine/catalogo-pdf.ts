/**
 * T-121: cuándo el bot manda el catálogo en PDF del negocio.
 *
 * Dos momentos: al saludar (si la dueña activó "Enviar el catálogo al
 * saludar") y cada vez que el cliente pide "el catálogo". Va como un mensaje
 * aparte DESPUÉS de la respuesta del bot, así el saludo o la respuesta de la
 * IA salen igual que siempre y el PDF llega detrás.
 */

import type { BusinessConfig, OutgoingMessage } from "@/core/types";
import { foldAccents } from "@/core/engine/text-normalize";

/** Pie del documento: corto y fijo, no pasa por la IA. */
export const TEXTO_CATALOGO = "Aquí está nuestro catálogo 📄";

/**
 * "¿Me mandas el catálogo?", "catalogo porfa", "tienen catálogos?". Se mira
 * la palabra sola y no frases enteras: es lo que escribe la gente y una
 * regla con frases se queda corta. Mandarlo de más (alguien que solo lo
 * nombra) cuesta poco; no mandarlo cuando lo pidió es lo que se nota.
 */
export function pideCatalogo(texto: string): boolean {
  return /\bcatalogos?\b/.test(foldAccents(texto));
}

/**
 * El nombre que ve el cliente siempre termina en ".pdf": sin la extensión,
 * algunos teléfonos no saben con qué abrir el archivo.
 */
function nombreConExtension(nombre: string): string {
  return /\.pdf$/i.test(nombre) ? nombre : `${nombre}.pdf`;
}

/**
 * El mensaje con el PDF, o `null` si no toca mandarlo en este turno.
 * `saludo`: es el primer mensaje de este contacto (no había lead) o pidió
 * "empezar de nuevo" (T-181: en la prueba del mayorista, después de reiniciar
 * la conversación el PDF nunca salía, aunque la dueña lo tenía "al saludar").
 */
export function mensajeCatalogo(
  config: BusinessConfig,
  para: string,
  texto: string,
  saludo: boolean,
  /**
   * T-182: el PDF ya salió en esta conversación. En la prueba llegó dos veces
   * seguidas (al "empecemos de nuevo" y un minuto después con "¿qué venden?"):
   * 24 MB repetidos. Ya enviado, solo se repite si el cliente lo pide.
   */
  yaEnviado = false,
  /**
   * T-204: el mensaje pide algo que el catálogo tiene (el buscador encontró
   * productos: "me interesan las bermudas"). La clienta llega de un anuncio
   * con algo en mente: se le responde con eso, y el PDF entero (24 MB) solo si
   * nombra el catálogo. Un saludo suelto o algo que no hay siguen recibiendo el PDF.
   */
  pideAlgoQueHay = false,
): OutgoingMessage | null {
  const catalogo = config.catalogoPdf;
  if (!catalogo) return null;
  if (yaEnviado && !pideCatalogo(texto)) return null;
  if (pideAlgoQueHay && !pideCatalogo(texto)) return null;
  // T-196: ya no sale por "¿qué venden?" (esa regla tomaba "¿qué tallas
  // tiene?" como pedir el catálogo y mandaba 24 MB otra vez): solo al saludar
  // o cuando el cliente nombra el catálogo.
  const toca = (saludo && catalogo.enviarAlSaludar) || pideCatalogo(texto);
  if (!toca) return null;
  return {
    to: para,
    text: TEXTO_CATALOGO,
    documento: { url: catalogo.url, nombreArchivo: nombreConExtension(catalogo.nombreArchivo) },
  };
}
