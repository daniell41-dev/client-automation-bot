/**
 * T-164/T-166: en qué moneda paga el cliente un pedido.
 *
 * Un negocio que acepta varias monedas (T-163) NO le pregunta al cliente en
 * cuál va a pagar (T-166, decisión del usuario): el resumen trae el total en
 * cada moneda, al confirmar le llegan todas las cuentas agrupadas por moneda,
 * y la moneda en que pagó sale de su comprobante. Así venden en Venezuela, y
 * la pregunta era un paso de más.
 *
 * Si el cliente la dice por su cuenta ("pago en dólares"), se aprovecha: el
 * resumen y las cuentas salen solo en esa. Desde que se sabe la moneda, todo
 * lo que tiene plata usa `configDePago`: la misma config con los precios que
 * la dueña puso en esa moneda. Nunca se convierte entre monedas.
 *
 * Límites a propósito:
 * - Los precios al mayor solo existen en la moneda principal (decisión del
 *   usuario): en otra moneda se cobra el precio puesto, sin escalones.
 * - A domicilio con costo solo se ofrece la principal: el domicilio no tiene
 *   precio en otras monedas.
 */

import { costoEntrega, resumenCarrito, totalPedido } from "@/core/engine/flows/pedido";
import { foldAccents } from "@/core/engine/text-normalize";
import { formatoPrecioEntre, monedasEquivalentes, monedasExtraDe, nombreMonedaTitulo, redondearCentavos } from "@/core/moneda";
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
    monedaDelNegocio: config.currency,
    services: config.services.map((s) => ({ ...s, price: s.preciosMoneda?.[moneda] ?? s.price, preciosMayor: undefined })),
    ...(config.catalogo && { catalogo: { ...config.catalogo, escalonesMayor: undefined } }),
    ...(config.pedidos && { pedidos: { ...config.pedidos, costoDomicilio: undefined } }),
  };
}

export interface TotalEnMoneda {
  moneda: string;
  total: number;
}

/** T-166: el total del carrito en cada moneda en que se puede pagar, la principal primero. */
export function totalesPorMoneda(items: CartItem[], config: BusinessConfig, entrega: string | undefined): TotalEnMoneda[] {
  return monedasDePago(items, config, entrega).map((moneda) => {
    const enMoneda = configDePago(config, moneda);
    // En la principal, con precios al mayor si el pedido llega a un escalón.
    return { moneda, total: totalPedido(items, enMoneda.services, enMoneda, entrega) };
  });
}

/** T-166: "Bs. 3.850 · US$ 10 · 10 USDT". La principal va primero (T-172: los pesos llevan "COP" si no son la principal). */
export function textoTotales(totales: TotalEnMoneda[], locale?: string): string {
  const principal = totales[0]?.moneda ?? "";
  return totales.map((t) => formatoPrecioEntre(t.total, t.moneda, principal, locale)).join(" · ");
}

/**
 * T-166: el resumen del pedido. Con la moneda ya sabida, todo en esa moneda;
 * si no, las líneas en la principal y el total en cada moneda posible (el
 * cliente elige al pagar). Con una sola moneda posible, el resumen de siempre.
 */
export function resumenDelPedido(
  items: CartItem[],
  config: BusinessConfig,
  entrega: string | undefined,
  monedaPago: string | null | undefined,
): string {
  if (monedaPago) {
    const enMoneda = configDePago(config, monedaPago);
    return resumenCarrito(items, enMoneda.services, enMoneda, entrega);
  }
  const resumen = resumenCarrito(items, config.services, config, entrega);
  const totales = totalesPorMoneda(items, config, entrega);
  const lineas = resumen.split("\n");
  // `resumenCarrito` siempre termina con "Total: …": esa línea se reemplaza.
  if (totales.length < 2 || !lineas.at(-1)?.startsWith("Total:")) return resumen;
  // T-175: una moneda por línea, con su nombre. En una línea ("Bs. 3.850 ·
  // US$ 10 · 12 USDT · $ 1") se leía amontonado y "$ 1" parecía un dólar.
  lineas[lineas.length - 1] = [
    "Total:",
    ...totales.map((t) => `• ${nombreMonedaTitulo(t.moneda)}: ${formatoPrecioEntre(t.total, t.moneda, config.currency, config.locale)}`),
  ].join("\n");
  return lineas.join("\n");
}

/**
 * T-166: en qué moneda pagó el cliente, según su comprobante. Primero la
 * moneda que leyó la IA, si es una de las del pedido (dólares y USDT se
 * cruzan: la IA los confunde y la dueña los cobra igual). Si no la leyó, la
 * del total que coincide con el monto: 3.850 es el total en bolívares, 10 el
 * de dólares. `undefined` si no se sabe: quien llama deja la que tenía el
 * pedido, y las señales avisan si no cuadra.
 */
export function monedaDelComprobante(
  comprobante: { monto?: number; moneda?: string },
  totales: TotalEnMoneda[],
): string | undefined {
  const { monto, moneda } = comprobante;
  if (moneda) {
    return (totales.find((t) => t.moneda === moneda) ?? totales.find((t) => monedasEquivalentes(t.moneda, moneda)))?.moneda;
  }
  if (monto === undefined) return undefined;
  return totales.find((t) => redondearCentavos(t.total) === redondearCentavos(monto))?.moneda;
}

const PALABRAS: [string, RegExp][] = [
  // USDT primero: "usdt" también empieza con "usd".
  ["USDT", /\b(usdt|tether|binance|cripto)\b/],
  // Sin "$": en Colombia "$" son pesos.
  ["USD", /\b(usd|dolar(es)?)\b/],
  ["VES", /\b(bs|bs\.|bolivar(es)?|bolos?)\b/],
  ["COP", /\b(pesos?|cop)\b/],
];

/** La moneda que nombró el cliente ("pago en dólares", "por binance"), si está entre las posibles. */
export function leerMonedaElegida(texto: string, disponibles: string[]): string | undefined {
  const t = foldAccents(texto).toLowerCase();
  return PALABRAS.find(([m, r]) => disponibles.includes(m) && r.test(t))?.[0];
}
