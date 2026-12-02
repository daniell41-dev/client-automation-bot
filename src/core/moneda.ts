import type { BusinessConfig, Service } from "@/core/types";

/**
 * Precio legible para el cliente y la dueña, en la moneda del negocio.
 *
 * T-153: Intl escribe el bolívar como "VES 3.850" (con es-CO) o "Bs.S 3.850"
 * (con es-VE, el nombre de antes de la reconversión de 2021). En Venezuela
 * se escribe "Bs. 3.850": ese sale fijo.
 */
export function formatoPrecio(monto: number, moneda: string, locale = "es-CO"): string {
  // T-165: un comprobante de Zelle o Binance trae centavos (US$ 9,99), y
  // redondearlos haría decir "pagó US$ 10" a uno que pagó de menos. Los
  // pesos nunca se escriben con centavos; un monto entero, en ninguna moneda.
  const decimales = moneda !== "COP" && !Number.isInteger(monto) ? 2 : 0;
  const cifras = { minimumFractionDigits: decimales, maximumFractionDigits: decimales };
  try {
    if (moneda === "VES") return `Bs. ${new Intl.NumberFormat(locale, cifras).format(monto)}`;
    // USDT no es un código ISO: Intl no lo conoce y se escribe "10 USDT".
    if (moneda === "USDT") return `${new Intl.NumberFormat(locale, cifras).format(monto)} USDT`;
    return new Intl.NumberFormat(locale, { style: "currency", currency: moneda, ...cifras }).format(monto);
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

/**
 * T-165: al revisar un comprobante, dólares y USDT cuentan como la misma
 * moneda. Valen lo mismo para la dueña (que los cobra igual) y el modelo que
 * lee la captura los confunde seguido: marcarlos como "moneda distinta" sería
 * una alarma falsa en casi todos los pagos de Binance.
 */
export function monedasEquivalentes(a: string, b: string): boolean {
  const grupo = (m: string) => (m === "USDT" ? "USD" : m);
  return grupo(a) === grupo(b);
}

const ALIAS_MONEDA: Record<string, MonedaExtra> = {
  COP: "COP",
  VES: "VES",
  VEF: "VES",
  BS: "VES",
  "BS.": "VES",
  "BS.S": "VES",
  USD: "USD",
  "US$": "USD",
  USDT: "USDT",
};

/**
 * T-165: la moneda que el modelo leyó en un comprobante, normalizada. Lo que
 * no reconoce queda sin leer (`undefined`) en vez de invalidar el comprobante
 * entero: antes, un "USD" hacía fallar la lectura y al cliente le llegaba
 * "no pude leer bien el comprobante".
 */
export function leerMonedaComprobante(valor: unknown): MonedaExtra | undefined {
  if (typeof valor !== "string") return undefined;
  return ALIAS_MONEDA[valor.trim().toUpperCase()];
}

/** T-165: centavos sin errores de coma flotante (0,1 + 0,2 no da 0,3 exacto). */
export function redondearCentavos(monto: number): number {
  return Math.round(monto * 100) / 100;
}

/**
 * T-172: un precio en un negocio que maneja varias monedas. Los pesos se
 * escriben "$", igual que los dólares: en un negocio en bolívares, "$ 1" se
 * leía como un dólar, y la IA terminaba diciendo "no recibimos pesos". Ahí
 * llevan "COP". En un negocio en pesos se escriben como siempre ("$ 79.900").
 */
export function formatoPrecioEntre(monto: number, moneda: string, principal: string, locale?: string): string {
  const texto = formatoPrecio(monto, moneda, locale);
  return moneda === "COP" && principal !== "COP" ? `${texto} COP` : texto;
}

const NOMBRES: Record<string, string> = { VES: "bolívares", USD: "dólares", USDT: "USDT", COP: "pesos colombianos" };

/** T-172: el nombre de la moneda en palabras ("pesos colombianos"), para la IA. */
export function nombreMoneda(moneda: string): string {
  return NOMBRES[moneda] ?? moneda;
}

const TITULOS: Record<string, string> = { VES: "Bolívares", USD: "Dólares", USDT: "USDT", COP: "Pesos" };

/** T-175: el nombre de la moneda para encabezar una línea ("• Bolívares: Bs. 3.850"). */
export function nombreMonedaTitulo(moneda: string): string {
  return TITULOS[moneda] ?? moneda;
}
