/**
 * T-152: la lista de opciones que ve el cliente cuando el asistente le ofrece
 * varios productos. La arma el código y no la IA, igual que el resumen del
 * pedido: el precio sale del catálogo (nunca de lo que la IA "recuerda") y
 * el formato es siempre el mismo, una línea por producto.
 *
 * En la prueba real con los 116 jeans, la IA escribió un párrafo de cinco
 * líneas repitiendo "Skinny dama jean stretch tiro alto…" en cada opción.
 * `nombreCorto` quita lo que se repite en casi todo el catálogo y deja lo que
 * distingue a cada producto.
 */

import { foldAccents } from "@/core/engine/text-normalize";
import type { BusinessConfig, Service } from "@/core/types";
import { formatoPrecio, formatoPrecioEntre, otrosPreciosDe } from "@/core/moneda";

/** Con menos productos, "lo que se repite" no dice nada: se deja el nombre entero. */
const MIN_PRODUCTOS = 10;
/** Una palabra que está en el 80 % de los nombres no distingue a ninguno. */
const UMBRAL = 0.8;

const palabras = (nombre: string) => nombre.split(/\s+/).filter(Boolean);
const clave = (p: string) => foldAccents(p).toLowerCase();

/**
 * El nombre sin las palabras de relleno del catálogo. Una palabra frecuente
 * se conserva solo si casi siempre va con otra y aquí no: en un catálogo de
 * "tiro alto", el "tiro medio" se queda entero porque es justo lo que lo
 * distingue.
 */
export function nombreCorto(service: Service, catalogo: Service[]): string {
  if (catalogo.length < MIN_PRODUCTOS) return service.name;
  const total = catalogo.length;
  const freq = new Map<string, number>();
  const freqPar = new Map<string, number>();
  for (const s of catalogo) {
    const ps = palabras(s.name).map(clave);
    for (const p of new Set(ps)) freq.set(p, (freq.get(p) ?? 0) + 1);
    for (const par of new Set(ps.slice(1).map((p, i) => `${ps[i]} ${p}`))) freqPar.set(par, (freqPar.get(par) ?? 0) + 1);
  }
  const comun = (n: number | undefined) => (n ?? 0) / total >= UMBRAL;
  // Las palabras que casi siempre van seguidas de la misma ("tiro" → "alto").
  const pareja = new Map<string, string>();
  for (const [par, n] of freqPar) if (comun(n)) pareja.set(par.split(" ")[0], par.split(" ")[1]);

  const ps = palabras(service.name);
  const corto = ps
    .filter((p, i) => {
      const k = clave(p);
      if (!comun(freq.get(k))) return true;
      const siguiente = ps[i + 1] ? clave(ps[i + 1]) : undefined;
      return pareja.has(k) && siguiente !== undefined && pareja.get(k) !== siguiente;
    })
    .join(" ");
  return corto || service.name;
}

function formatPrice(config: BusinessConfig, price: number): string {
  return formatoPrecio(price, config.currency, config.locale);
}

/** "1. B1167 · Skinny 2 pinzas moldeador azul claro · $ 129.900", una línea por producto. */
export function listaDeProductos(productos: Service[], config: BusinessConfig): string {
  return productos
    .map((s, i) =>
      [
        `${i + 1}. ${s.referencia ? `${s.referencia} · ` : ""}${nombreCorto(s, config.services)}`,
        formatPrice(config, s.price),
        // T-163: los precios en otras monedas que puso la dueña, al lado.
        // T-172: con "COP" si el negocio no es en pesos ("$ 1" parecía un dólar).
        ...otrosPreciosDe(s, config).map((o) => formatoPrecioEntre(o.precio, o.moneda, config.currency, config.locale)),
      ].join(" · "),
    )
    .join("\n");
}

/** Cuántas opciones van en una lista: más de 8 por WhatsApp ya no se leen. */
export const MAX_EN_LISTA = 8;

/**
 * "Lo que manejamos: Skinny, Short, Bota Campana y Overol." Va cuando el
 * cliente pidió algo que no está (en la prueba real, "chaquetas"): en vez de
 * empujarle un jean cualquiera, se le muestra qué hay para que elija.
 */
export function lineaCategorias(categorias: { nombre: string }[], max = MAX_EN_LISTA): string {
  // T-184: "Jeans>Skinny, Jeans>Recto…" (así vienen de Tienda Nube u otra
  // tienda) salía tal cual al cliente. Se agrupan: "Jeans (skinny y recto)".
  const grupos = new Map<string, string[]>();
  for (const { nombre } of categorias) {
    if (!nombre.trim() || nombre.trim().startsWith("#")) continue;
    const [grupo, ...resto] = nombre.split(">").map((p) => p.trim()).filter(Boolean);
    if (!grupo) continue;
    const subs = grupos.get(grupo) ?? [];
    const sub = resto.join(" ").toLowerCase();
    if (sub && !subs.includes(sub)) subs.push(sub);
    grupos.set(grupo, subs);
  }
  const unir = (xs: string[]) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}`);
  const nombres = [...grupos.entries()].slice(0, max).map(([g, subs]) => (subs.length ? `${g} (${unir(subs)})` : g));
  if (nombres.length === 0) return "";
  const texto = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}`;
  return `Lo que manejamos: ${texto}.`;
}

/** Cuántas de las categorías ya nombró la IA en su texto (si ya las dijo, no se repiten). */
export function categoriasNombradas(texto: string, categorias: { nombre: string }[]): number {
  const t = clave(texto);
  return categorias.filter((c) => t.includes(clave(c.nombre))).length;
}

/**
 * T-182: el precio "desde" sin productos de prueba. En la demo salió
 * "Precios desde $ 1" por un producto cargado a $1: un precio menor al 10 %
 * del precio típico (la mediana) no representa al catálogo y se ignora.
 */
export function precioDesde(disponibles: Service[]): number | undefined {
  const precios = disponibles.map((s) => s.price).filter((p) => p > 0).sort((a, b) => a - b);
  if (precios.length === 0) return undefined;
  const mediana = precios[Math.floor(precios.length / 2)];
  return precios.find((p) => p >= mediana * 0.1);
}

/** "Jeans>Bota Campana" → "bota campana": la subcategoría, en minúscula para leerla en una frase. */
const enFrase = (t: string) => t.trim().toLowerCase();

/**
 * T-181: la respuesta a "¿qué venden?" en un catálogo grande. En la prueba
 * con 136 jeans, la IA saludó otra vez ("¡Hola! Vendemos jeans hermosos…") y
 * mostró 5 skinny al azar: el cliente no se enteraba de que también hay
 * rectos, shorts u overoles. Aquí sale todo lo que maneja el negocio, agrupado
 * por categoría ("Jeans>Skinny" de Tienda Nube u otra tienda → "Jeans: skinny,
 * recto…"), con el precio más bajo, y se le pregunta qué busca. Lo arma el
 * código: siempre completo y con precios del catálogo.
 */
export function resumenDelCatalogo(disponibles: Service[], config: BusinessConfig): string {
  const grupos = new Map<string, Map<string, number>>();
  for (const s of disponibles) {
    const cat = s.categoria?.trim();
    // Una fórmula rota de Excel ("#N/A") no es una categoría.
    if (!cat || cat.startsWith("#")) continue;
    const [grupo, ...resto] = cat.split(">").map((p) => p.trim()).filter(Boolean);
    if (!grupo) continue;
    const subs = grupos.get(grupo) ?? new Map<string, number>();
    const sub = resto.join(" ");
    if (sub) subs.set(sub, (subs.get(sub) ?? 0) + 1);
    grupos.set(grupo, subs);
  }
  const desde = precioDesde(disponibles);
  const lineas = [...grupos.entries()]
    // Primero la categoría con más productos: es por lo que más le escriben.
    .sort((a, b) => [...b[1].values()].reduce((x, y) => x + y, 0) - [...a[1].values()].reduce((x, y) => x + y, 0))
    .slice(0, MAX_EN_LISTA)
    .map(([grupo, subs]) => {
      const nombres = [...subs.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => enFrase(n));
      if (nombres.length === 0) return `• ${grupo}`;
      const lista = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}`;
      return `• ${grupo}: ${lista}`;
    });
  return [
    "¡Con gusto! Esto es lo que manejamos:",
    ...(lineas.length ? ["", ...lineas] : []),
    ...(desde !== undefined ? ["", `Precios desde ${formatoPrecio(desde, config.currency, config.locale)}.`] : []),
    "",
    "¿Qué estilo le interesa? Si tiene la referencia, también me la puede decir.",
  ].join("\n");
}
