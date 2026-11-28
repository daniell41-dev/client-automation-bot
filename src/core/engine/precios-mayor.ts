/**
 * T-142: precios por cantidad (al detal y al mayor).
 *
 * El primer mayorista real cobra tres precios: al detal, de 6 a 11 unidades y
 * de 12 en adelante. Lo que cuenta son las unidades de TODO el pedido, sin
 * importar la referencia: 4 jeans de la 102 y 4 de la 105 son 8 unidades, o
 * sea precio de 6. Los escalones son los mismos para todo el catálogo
 * (`catalogo.escalonesMayor`) y cada producto pone su precio de cada uno
 * (`Service.preciosMayor`), así la dueña configura el corte una sola vez.
 *
 * Todo el que calcula un total (resumen, pedido guardado, comprobante, prompt
 * de la IA) pasa por acá: si cada uno sumara a su manera, el resumen podría
 * decir un total y el comprobante compararse contra otro.
 */

import type { BusinessConfig, CartItem, Service } from "@/core/types";
import { foldAccents } from "@/core/engine/text-normalize";

/** Un escalón ya resuelto para un producto: desde cuántas unidades y a qué precio. */
export interface PrecioMayor {
  desde: number;
  precio: number;
}

/** Los escalones del negocio (vacío = no vende al mayor). */
export function escalonesDe(config: Pick<BusinessConfig, "catalogo">): number[] {
  return config.catalogo?.escalonesMayor ?? [];
}

/**
 * La tabla de precios al mayor de un producto. Un escalón sin precio cargado
 * se salta: con [6, 12] y solo el precio de 6, de 12 en adelante sigue
 * valiendo el de 6 (nunca se vuelve al detal por subir la cantidad).
 */
export function preciosMayorDe(service: Pick<Service, "preciosMayor">, config: Pick<BusinessConfig, "catalogo">): PrecioMayor[] {
  const precios = service.preciosMayor ?? [];
  return escalonesDe(config).flatMap((desde, i) => {
    const precio = precios[i];
    return typeof precio === "number" ? [{ desde, precio }] : [];
  });
}

/** El precio unitario para una cantidad total: el del escalón más alto alcanzado, o el base. */
export function precioSegunUnidades(base: number, tabla: PrecioMayor[], unidades: number): number {
  let precio = base;
  for (const e of tabla) if (unidades >= e.desde) precio = e.precio;
  return precio;
}

/** Unidades de todo el pedido: se suman todas las líneas, de cualquier referencia. */
export function unidadesPedido(items: Pick<CartItem, "cantidad">[]): number {
  return items.reduce((total, item) => total + item.cantidad, 0);
}

/** Precio unitario de un producto dentro de un pedido de `unidades` unidades. */
export function precioUnitario(service: Service, config: Pick<BusinessConfig, "catalogo">, unidades: number): number {
  return precioSegunUnidades(service.price, preciosMayorDe(service, config), unidades);
}

/** El escalón que aplica al pedido (para avisar "precio al mayor"), o `undefined` si va al detal. */
export function escalonAplicado(config: Pick<BusinessConfig, "catalogo">, unidades: number): number | undefined {
  return escalonesDe(config).filter((e) => unidades >= e).at(-1);
}

/** ¿Algún producto disponible tiene precio al mayor? */
export function vendeAlMayor(config: BusinessConfig): boolean {
  return config.services.some((s) => s.disponible !== false && preciosMayorDe(s, config).length > 0);
}

/**
 * "¿Cuánto al por mayor?", "precio mayorista", "por mayor". Solo a quien lo
 * pregunta se le dan esos precios (decisión del negocio): el resto ve el
 * detal y el mayor se aplica solo en el total.
 */
export function preguntaPorMayor(texto: string): boolean {
  return /\b(al\s+(por\s+)?mayor|por\s+mayor|mayoris(ta|tas|teo))\b/.test(foldAccents(texto).toLowerCase());
}

type Formato = (precio: number) => string;

/** "Al detal $ 35.000 · desde 6 und. $ 30.000 · desde 12 und. $ 27.000" */
export function lineaPrecios(service: Service, config: BusinessConfig, formato: Formato): string {
  const tabla = preciosMayorDe(service, config);
  return [`al detal ${formato(service.price)}`, ...tabla.map((e) => `desde ${e.desde} und. ${formato(e.precio)}`)].join(" · ");
}

/**
 * La respuesta a "¿y al por mayor?" en el modo guiado: los productos con
 * precio al mayor, uno por línea, y la regla de cómo se cuentan las
 * unidades (que es lo primero que pregunta un mayorista).
 */
export function respuestaPreciosMayor(config: BusinessConfig, formato: Formato, max = 8): string {
  const productos = config.services.filter((s) => s.disponible !== false && preciosMayorDe(s, config).length > 0);
  const lineas = productos
    .slice(0, max)
    .map((s) => `• ${s.referencia ? `${s.referencia} · ` : ""}${s.name}: ${lineaPrecios(s, config, formato)}`);
  const resto = productos.length > max ? `\n…y ${productos.length - max} más. Pregúnteme por la referencia que le interesa.` : "";
  return `Nuestros precios al mayor 📦\n\n${lineas.join("\n")}${resto}\n\nSe cuentan todas las unidades del pedido, aunque sean de referencias distintas.`;
}
