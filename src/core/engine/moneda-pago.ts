/**
 * T-164: en qué moneda paga el cliente un pedido.
 *
 * Un negocio que acepta varias monedas (T-163) pregunta antes del resumen,
 * igual que pregunta "¿retira o domicilio?". Desde ahí, todo lo que tiene
 * plata (resumen, total, pedido registrado, aviso a la dueña, revisión del
 * comprobante) usa `configDePago`: la misma config con los precios que la
 * dueña puso en esa moneda. Nunca se convierte entre monedas.
 *
 * Límites a propósito de la primera versión:
 * - Los precios al mayor solo existen en la moneda principal (decisión del
 *   usuario): en otra moneda se cobra el precio puesto, sin escalones.
 * - A domicilio con costo solo se ofrece la principal: el domicilio no tiene
 *   precio en otras monedas.
 */

import { costoEntrega, totalPedido } from "@/core/engine/flows/pedido";
import { foldAccents } from "@/core/engine/text-normalize";
import { formatoPrecio, monedasExtraDe } from "@/core/moneda";
import type { BusinessConfig, CartItem } from "@/core/types";

/** Las monedas en que se puede pagar ESTE carrito, la principal primero. */
export function monedasDePago(items: CartItem[], config: BusinessConfig, entrega: string | undefined): string[] {
  const principal = config.currency;
  if (items.length === 0 || costoEntrega(config, entrega) > 0) return [principal];
  const extras = monedasExtraDe(principal, config.monedasExtra).filter((m) =>
    items.every((item) => {
      const precio = config.services.find((s) => s.id === item.serviceId)?.preciosMoneda?.[m];
      return precio !== undefined && precio > 0;
    }),
  );
  return [principal, ...extras];
}

/** La config para cobrar en `moneda`: precios de la dueña en esa moneda, sin escalones ni domicilio. */
export function configDePago(config: BusinessConfig, moneda: string | null | undefined): BusinessConfig {
  if (!moneda || moneda === config.currency) return config;
  return {
    ...config,
    currency: moneda,
    services: config.services.map((s) => ({ ...s, price: s.preciosMoneda?.[moneda] ?? s.price, preciosMayor: undefined })),
    ...(config.catalogo && { catalogo: { ...config.catalogo, escalonesMayor: undefined } }),
    ...(config.pedidos && { pedidos: { ...config.pedidos, costoDomicilio: undefined } }),
  };
}

const ETIQUETA: Record<string, string> = { VES: "Bs", USD: "USD", USDT: "USDT", COP: "Pesos" };

/** Los botones de la pregunta ("Bs", "USD", "USDT"). */
export function opcionesMoneda(monedas: string[]): string[] {
  return monedas.map((m) => ETIQUETA[m] ?? m);
}

/** "¿En qué moneda va a pagar?" con el total de este pedido en cada moneda posible. */
export function preguntaMoneda(items: CartItem[], config: BusinessConfig, entrega: string | undefined): string {
  const lineas = monedasDePago(items, config, entrega).map((m) => {
    const enMoneda = configDePago(config, m);
    // En la principal, con precios al mayor si el pedido llega a un escalón.
    return `• ${formatoPrecio(totalPedido(items, enMoneda.services, enMoneda, entrega), m, config.locale)}`;
  });
  return ["¿En qué moneda va a pagar?", ...lineas].join("\n");
}

const PALABRAS: [string, RegExp][] = [
  // USDT primero: "usdt" también empieza con "usd".
  ["USDT", /\b(usdt|tether|binance|cripto)\b/],
  // Sin "$": en Colombia "$" son pesos.
  ["USD", /\b(usd|dolar(es)?)\b/],
  ["VES", /\b(bs|bs\.|bolivar(es)?|bolos?)\b/],
  ["COP", /\b(pesos?|cop)\b/],
];

/** La moneda que nombró el cliente ("en dólares", el botón "USDT"), si está entre las posibles. */
export function leerMonedaElegida(texto: string, disponibles: string[]): string | undefined {
  const t = foldAccents(texto).toLowerCase();
  return PALABRAS.find(([m, r]) => disponibles.includes(m) && r.test(t))?.[0];
}
