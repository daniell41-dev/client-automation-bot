/**
 * T-238: la "ficha" del cliente que ve la IA — lo que ya le compró al negocio.
 *
 * Por qué: el asistente recordaba solo los últimos 10 mensajes (se borran a
 * las 24 h sin hablar). Un mayorista que vuelve a la semana a pedir "lo mismo
 * de la otra vez" o "la talla de siempre" tenía que explicarlo todo de nuevo,
 * aunque sus pedidos estaban guardados en la base. Se evaluó Mem0 (memoria
 * con IA, de otra empresa) y se descartó: lo útil para vender son datos
 * ordenados que ya tenemos (qué compró, en qué talla, cómo lo recibió), no
 * recuerdos sueltos de la charla, y no hace falta mandar los datos de los
 * clientes a un tercero ni pagar una llamada de IA extra por mensaje.
 *
 * Puro: recibe los pedidos ya leídos y devuelve lo que va en el prompt.
 */

import type { EstadoPedido, Pedido } from "@/core/storage/pedido-repository";
import { DEFAULT_TIMEZONE } from "@/core/timezone";

/** Cuántos pedidos ve la IA: con 3 alcanza para saber talla y gustos, y cada línea se paga en cada mensaje. */
export const MAX_COMPRAS = 3;

/** Cuántos productos por pedido: un mayorista puede llevar 20 referencias y no hace falta listarlas todas. */
export const MAX_PRODUCTOS_POR_COMPRA = 5;

/** Un pedido que no se concretó no es una compra: no se le recuerda al cliente algo que no se llevó. */
const NO_ES_COMPRA: EstadoPedido[] = ["rechazado", "vencido"];

/** Todavía no lo confirmó la tienda: la IA no debe hablar de él como algo ya entregado. */
const SIN_CONFIRMAR: EstadoPedido[] = ["esperando_pago", "por_verificar"];

export interface CompraAnterior {
  /** "12 nov 2026", en la zona horaria del negocio. */
  fecha: string;
  /** "2 × Jean recto Ref R0002 · Talla 10" (el nombre ya trae la talla, T-104). */
  productos: string[];
  /** Cuántos productos más tenía el pedido y no se listan. */
  masProductos: number;
  modalidad?: string;
  /**
   * A nombre de quién quedó el pedido. Hace falta porque el nombre del lead se
   * borra a las 24 h sin hablar si no hay nada confirmado
   * (`limpiarDatosCapturados`): sin esto la IA no sabría cómo se llama quien vuelve.
   */
  cliente?: string;
  /** El pedido todavía espera el pago o la revisión de la tienda. */
  sinConfirmar: boolean;
}

export function comprasAnteriores(pedidos: Pedido[], timezone: string = DEFAULT_TIMEZONE): CompraAnterior[] {
  const fecha = new Intl.DateTimeFormat("es-CO", { timeZone: timezone, day: "numeric", month: "short", year: "numeric" });
  return [...pedidos]
    .filter((p) => !NO_ES_COMPRA.includes(p.estado) && p.items.length > 0)
    .sort((a, b) => b.creadoEn.localeCompare(a.creadoEn))
    .slice(0, MAX_COMPRAS)
    .map((p) => ({
      // "12 de nov. de 2026" → "12 nov 2026": más corto y sin puntos que la IA copie.
      fecha: fecha.format(new Date(p.creadoEn)).replace(/ de /g, " ").replace(/\./g, ""),
      productos: p.items.slice(0, MAX_PRODUCTOS_POR_COMPRA).map((i) => `${i.cantidad} × ${i.nombre}`),
      masProductos: Math.max(0, p.items.length - MAX_PRODUCTOS_POR_COMPRA),
      ...(p.modalidad && { modalidad: p.modalidad }),
      ...(p.cliente?.trim() && { cliente: p.cliente.trim() }),
      sinConfirmar: SIN_CONFIRMAR.includes(p.estado),
    }));
}
