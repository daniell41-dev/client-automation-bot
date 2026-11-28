import type { BusinessConfig, Service } from "@/core/types";

/**
 * Precio legible para el cliente y la dueña, en la moneda del negocio.
 *
 * T-153: Intl escribe el bolívar como "VES 3.850" (con es-CO) o "Bs.S 3.850"
 * (con es-VE, el nombre de antes de la reconversión de 2021). En Venezuela
 * se escribe "Bs. 3.850": ese sale fijo.
 */
export function formatoPrecio(monto: number, moneda: string, locale = "es-CO"): string {
  try {
    if (moneda === "VES") {
      return `Bs. ${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(monto)}`;
    }
    return new Intl.NumberFormat(locale, { style: "currency", currency: moneda, maximumFractionDigits: 0 }).format(monto);
  } catch {
    return `${monto} ${moneda}`;
  }
}

/**
 * T-162: las monedas en que un negocio puede vender. La moneda es del
 * negocio entero: cambiarla NO convierte los precios (la dueña los revisa en
 * el Catálogo). El sistema nunca calcula tasas de cambio.
 */
export const MONEDAS_PRINCIPALES = ["COP", "VES", "USD"] as const;
export type MonedaPrincipal = (typeof MONEDAS_PRINCIPALES)[number];

export function esMonedaPrincipal(moneda: unknown): moneda is MonedaPrincipal {
  return typeof moneda === "string" && (MONEDAS_PRINCIPALES as readonly string[]).includes(moneda);
}

/**
 * T-163: otras monedas en que el negocio acepta pagos, con un precio por
 * producto que pone la dueña (USDT no es moneda oficial: es la cripto que se
 * usa en Venezuela, y solo puede ser una moneda extra).
 */
export const MONEDAS_EXTRA = ["COP", "VES", "USD", "USDT"] as const;
export type MonedaExtra = (typeof MONEDAS_EXTRA)[number];

/** Las extras válidas para un negocio: sin repetir ni incluir la principal. */
export function monedasExtraDe(principal: string, extras: readonly string[] | undefined): MonedaExtra[] {
  const vistas = new Set<string>([principal]);
  return (extras ?? []).filter(
    (m): m is MonedaExtra => (MONEDAS_EXTRA as readonly string[]).includes(m) && !vistas.has(m) && Boolean(vistas.add(m)),
  );
}

/** El símbolo para el campo de precio del portal ("Bs." y no "$" en un negocio en bolívares). */
export function simboloMoneda(moneda: string): string {
  return ({ COP: "$", VES: "Bs.", USD: "US$", USDT: "USDT" } as Record<string, string>)[moneda] ?? moneda;
}

/**
 * T-163: los precios del producto en las otras monedas que el negocio acepta
 * hoy (si la dueña quitó una moneda, su precio viejo no se muestra).
 */
export function otrosPreciosDe(
  service: Pick<Service, "preciosMoneda">,
  config: Pick<BusinessConfig, "currency" | "monedasExtra">,
): { moneda: MonedaExtra; precio: number }[] {
  return monedasExtraDe(config.currency, config.monedasExtra).flatMap((moneda) => {
    const precio = service.preciosMoneda?.[moneda];
    return precio !== undefined && precio > 0 ? [{ moneda, precio }] : [];
  });
}
