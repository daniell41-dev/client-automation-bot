/**
 * T-177: la tasa del día. La dueña pone el precio de cada producto en
 * dólares y, en un solo lugar, cuánto vale el dólar hoy en la moneda del
 * negocio ("1 US$ = Bs. 385"). El precio en la moneda principal se calcula
 * solo: cuando sube el dólar, cambia la tasa una vez y no producto por
 * producto (así vende el cliente de Venezuela).
 *
 * La tasa la decide la dueña; el sistema nunca la busca ni la inventa. Un
 * pedido ya confirmado guarda su total y no cambia con la tasa nueva.
 */

import { monedasExtraDe } from "@/core/moneda";
import type { BusinessConfig } from "@/core/types";

/** Precio en la moneda principal: dólares por la tasa, redondeado a la unidad (decisión del usuario). */
export function precioConTasa(precioDolar: number, tasa: number): number {
  return Math.round(precioDolar * tasa);
}

/** ¿Este negocio calcula sus precios con la tasa? Tasa puesta, negocio que no es en dólares y que acepta dólares. */
export function usaTasa(config: Pick<BusinessConfig, "currency" | "monedasExtra" | "tasaDolar">): boolean {
  return (
    (config.tasaDolar ?? 0) > 0 &&
    config.currency !== "USD" &&
    monedasExtraDe(config.currency, config.monedasExtra).includes("USD")
  );
}

/**
 * La config con el precio principal de cada producto calculado con la tasa.
 * Solo los productos con precio en dólares: el resto conserva el suyo. Si
 * no aplica, devuelve la misma config.
 */
export function aplicarTasa<T extends Pick<BusinessConfig, "currency" | "monedasExtra" | "tasaDolar" | "services">>(config: T): T {
  if (!usaTasa(config)) return config;
  const tasa = config.tasaDolar!;
  return {
    ...config,
    services: config.services.map((s) => {
      const dolar = s.preciosMoneda?.USD;
      return dolar !== undefined && dolar > 0 ? { ...s, price: precioConTasa(dolar, tasa) } : s;
    }),
  };
}
