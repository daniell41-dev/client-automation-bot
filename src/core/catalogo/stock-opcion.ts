/**
 * T-179: unidades por opción (por talla) de un producto.
 *
 * El mayorista de jeans tiene 4 unidades de la R0018, pero ninguna en talla 6.
 * Con stock solo por producto, el asistente aceptaba "6 de la talla 6" y el
 * pedido llegaba a la dueña sin poder cumplirse. Ahora un producto con UN solo
 * detalle (la talla) puede llevar `stockPorOpcion`: { "6": 0, "8": 1, … }.
 *
 * Decisiones:
 * - **Sin migración.** La tabla `inventario` (0010) ya guarda un contador por
 *   texto (`service_id`): la talla se guarda como otra fila con la clave
 *   "ref-r0018::8". El descuento sigue siendo UNA llamada atómica que lleva el
 *   total del producto Y la fila de cada talla: si una talla no alcanza, no se
 *   descuenta nada.
 * - **Solo con un detalle.** Con talla Y color, la línea del carrito guarda la
 *   combinación ("Talla 30, Color Azul") y el stock tendría que ser por
 *   combinación; eso es otra tarea. Con varios detalles se ignora el mapa.
 * - **El total es la suma.** Con unidades por talla, `stock` deja de ser algo
 *   que la dueña escribe: se calcula, para que nunca se contradigan.
 * - **T-201: una talla vacía cuenta como 0.** Antes "vacío" quería decir "sin
 *   límite propio" y en la demo el asistente ofreció y anotó una talla 6 que la
 *   dueña había dejado en blanco porque no había. Una dueña lee una casilla
 *   vacía como "no hay": en cuanto un producto tiene unidades por talla, cada
 *   talla sin número vale 0. Para no controlar por talla se borran todas.
 */

import type { BusinessConfig, CartItem, Service, Trato } from "@/core/types";
import type { InventoryRepository } from "@/core/storage/inventory-repository";
import { detallesDe } from "@/core/engine/detalles";
import { segunTrato } from "@/core/ai/trato";

const SEPARADOR = "::";

const doblar = (t: string) =>
  t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** La clave en `inventario.service_id`: el id del producto, o "id::talla" para una talla. */
export function claveStock(serviceId: string, opcion?: string): string {
  return opcion === undefined ? serviceId : `${serviceId}${SEPARADOR}${doblar(opcion)}`;
}

/** ¿Es la fila de una talla (y no el total de un producto)? */
export function esClaveDeOpcion(clave: string): boolean {
  return clave.includes(SEPARADOR);
}

/**
 * Las unidades por opción que valen para este producto: solo con un detalle y
 * solo de opciones que existen (si la dueña quitó la talla 16 del producto,
 * sus unidades no deben seguir contando). Una opción sin número vale 0 (T-201).
 * `undefined` si no aplica: sin mapa, o con un mapa sin ninguna opción real.
 */
export function stockPorOpcionDe(service: Service): Record<string, number> | undefined {
  const detalles = detallesDe(service);
  if (!service.stockPorOpcion || detalles.length !== 1) return undefined;
  const opciones = detalles[0].opciones;
  const escritas: Record<string, number> = {};
  for (const [opcion, unidades] of Object.entries(service.stockPorOpcion)) {
    const real = opciones.find((o) => doblar(o) === doblar(opcion));
    if (real !== undefined) escritas[real] = (escritas[real] ?? 0) + unidades;
  }
  if (Object.keys(escritas).length === 0) return undefined;
  return Object.fromEntries(opciones.map((o) => [o, escritas[o] ?? 0]));
}

/**
 * El producto listo para guardar: el mapa limpio y el total igual a la suma.
 * Lo usan el portal y la importación antes de pasar por Zod (regla 5).
 */
export function conStockPorOpcion(service: Service): Service {
  const mapa = stockPorOpcionDe(service);
  if (!mapa) {
    if (service.stockPorOpcion === undefined) return service;
    const resto = { ...service };
    delete resto.stockPorOpcion;
    return resto;
  }
  return { ...service, stockPorOpcion: mapa, stock: Object.values(mapa).reduce((a, b) => a + b, 0) };
}

/** Las filas de `inventario` que hay que fijar al guardar: el total y una por talla. */
export function filasDeStock(service: Service): { clave: string; stock: number }[] {
  if (service.stock === undefined) return [];
  const mapa = stockPorOpcionDe(service);
  return [
    { clave: claveStock(service.id), stock: service.stock },
    ...Object.entries(mapa ?? {}).map(([opcion, stock]) => ({ clave: claveStock(service.id, opcion), stock })),
  ];
}

/**
 * Qué descontar (o devolver) por un carrito: el total de cada producto y,
 * para los que tienen unidades por talla, la talla de cada línea. Reemplaza a
 * `cantidadesPorProducto` en el inventario.
 */
export function lineasDeStock(items: CartItem[], services: Service[]): { serviceId: string; cantidad: number }[] {
  const porClave = new Map<string, number>();
  const sumar = (clave: string, cantidad: number) => porClave.set(clave, (porClave.get(clave) ?? 0) + cantidad);
  for (const item of items) {
    sumar(claveStock(item.serviceId), item.cantidad);
    const service = services.find((s) => s.id === item.serviceId);
    const mapa = service ? stockPorOpcionDe(service) : undefined;
    if (mapa && item.variante !== undefined && Object.keys(mapa).some((o) => doblar(o) === doblar(item.variante!))) {
      sumar(claveStock(item.serviceId, item.variante), item.cantidad);
    }
  }
  return [...porClave].map(([serviceId, cantidad]) => ({ serviceId, cantidad }));
}

/**
 * Cómo nombrarle al cliente lo que se acabó: "Jean recto (talla 8)". Si se
 * acabó una talla Y el total, se nombra solo la talla: es lo que el cliente
 * puede cambiar.
 */
export function nombresDeFaltantes(claves: string[], services: Service[]): string[] {
  const conTalla = new Set(claves.filter(esClaveDeOpcion).map((c) => c.split(SEPARADOR)[0]));
  const nombres: string[] = [];
  for (const clave of claves) {
    const [id, opcion] = clave.split(SEPARADOR);
    if (opcion === undefined && conTalla.has(id)) continue;
    const service = services.find((s) => s.id === id);
    if (!service) {
      nombres.push(id);
      continue;
    }
    if (opcion === undefined) {
      nombres.push(service.name);
      continue;
    }
    const detalle = detallesDe(service)[0];
    const real = detalle?.opciones.find((o) => doblar(o) === opcion) ?? opcion;
    nombres.push(`${service.name} (${(detalle?.nombre ?? "opción").toLowerCase()} ${real})`);
  }
  return nombres;
}

/** Las opciones en 0 según el catálogo, para que la IA no las ofrezca ("Tallas agotadas: 6, 10"). */
export function opcionesAgotadas(service: Service): string[] {
  const mapa = stockPorOpcionDe(service);
  return mapa ? Object.entries(mapa).filter(([, n]) => n === 0).map(([o]) => o) : [];
}

/**
 * El cambio que hace el Catálogo cuando la dueña escribe las unidades de una
 * talla (`undefined` = borró la celda). Devuelve el mapa y el total juntos
 * para que la pantalla nunca muestre un total que no es la suma.
 */
export function cambiarStockDeOpcion(service: Service, opcion: string, unidades: number | undefined): Pick<Service, "stockPorOpcion" | "stock"> {
  const mapa = { ...(service.stockPorOpcion ?? {}) };
  if (unidades === undefined) delete mapa[opcion];
  else mapa[opcion] = unidades;
  if (Object.keys(mapa).length === 0) return { stockPorOpcion: undefined, stock: service.stock };
  return { stockPorOpcion: mapa, stock: Object.values(mapa).reduce((a, b) => a + b, 0) };
}

/**
 * T-190: solo las filas que la dueña cambió. Antes, cada guardado del
 * Catálogo volvía a fijar TODAS las unidades a lo escrito, y así borraba lo
 * que ya habían descontado las ventas: en la prueba la talla 8 decía 20 en
 * la pantalla mientras el inventario real ya iba en 0, y guardar otra cosa
 * (el precio) la devolvía a 20. Ahora una talla solo se fija si su número
 * escrito cambió o es nueva.
 */
export function filasQueCambiaron(antes: Service[], despues: Service[]): { clave: string; stock: number }[] {
  const previas = new Map(antes.flatMap(filasDeStock).map((f) => [f.clave, f.stock]));
  return despues.flatMap(filasDeStock).filter((f) => previas.get(f.clave) !== f.stock);
}

/** T-198: de a cuántas claves se pide el inventario (una consulta con cientos de claves no cabe en la URL). */
const CLAVES_POR_CONSULTA = 150;

/**
 * T-198: el catálogo con las unidades que QUEDAN por talla (lo que descuentan
 * las ventas, tabla `inventario`) en vez de las que escribió la dueña. Antes
 * la IA veía el número del Catálogo: una talla agotada por pedidos se seguía
 * ofreciendo y solo la frenaba el inventario al confirmar, cuando el cliente
 * ya la había elegido. Es solo para lo que ve la IA: no se guarda.
 *
 * Si el inventario falla, devuelve el catálogo como estaba: mejor responder
 * con el número de la dueña que no responder.
 */
export async function conStockReal(
  config: BusinessConfig,
  inventario: Pick<InventoryRepository, "getStock">,
  negocio: string,
): Promise<BusinessConfig> {
  const conTallas = config.services
    .map((s) => ({ s, mapa: stockPorOpcionDe(s) }))
    .filter((x): x is { s: Service; mapa: Record<string, number> } => Boolean(x.mapa));
  // T-222: también los productos sin tallas con unidades controladas (un plato
  // del restaurante). Antes solo se leían las tallas: un plato que se acabó
  // con las ventas se seguía ofreciendo hasta el momento de confirmar.
  const conTotal = config.services.filter((s) => s.stock !== undefined && !stockPorOpcionDe(s));
  if (conTallas.length === 0 && conTotal.length === 0) return config;
  const claves = [
    ...conTallas.flatMap(({ s, mapa }) => Object.keys(mapa).map((o) => claveStock(s.id, o))),
    ...conTotal.map((s) => claveStock(s.id)),
  ];
  let reales: Record<string, number>;
  try {
    const partes = await Promise.all(
      Array.from({ length: Math.ceil(claves.length / CLAVES_POR_CONSULTA) }, (_, i) =>
        inventario.getStock(negocio, claves.slice(i * CLAVES_POR_CONSULTA, (i + 1) * CLAVES_POR_CONSULTA)),
      ),
    );
    reales = Object.assign({}, ...partes);
  } catch (err) {
    console.error("[Stock] no se pudo leer el inventario; la IA ve las unidades del Catálogo:", err);
    return config;
  }
  const porId = new Map<string, Service>([
    ...conTallas.map(({ s, mapa }): [string, Service] => {
      const quedan = Object.fromEntries(Object.entries(mapa).map(([o, n]) => [o, reales[claveStock(s.id, o)] ?? n]));
      return [s.id, { ...s, stockPorOpcion: quedan, stock: Object.values(quedan).reduce((a, b) => a + b, 0) }];
    }),
    ...conTotal.map((s): [string, Service] => [s.id, { ...s, stock: reales[claveStock(s.id)] ?? s.stock }]),
  ]);
  return { ...config, services: config.services.map((s) => porId.get(s.id) ?? s) };
}

/** T-201: "La talla 6 del Jean de prueba está agotada. Tenemos: 8 y 10. ¿Cuál le sirve?" */
export function respuestaOpcionAgotada(servicio: Service, opcion: string, nombreProducto: string, trato: Trato = "usted"): string {
  const detalle = detallesDe(servicio)[0]?.nombre.toLowerCase() ?? "opción";
  const agotadas = opcionesAgotadas(servicio);
  const hay = (detallesDe(servicio)[0]?.opciones ?? []).filter((o) => !agotadas.includes(o));
  if (hay.length === 0) return `El ${nombreProducto} está agotado en todas las ${detalle}s por ahora.`;
  const lista = hay.length === 1 ? hay[0] : `${hay.slice(0, -1).join(", ")} y ${hay.at(-1)}`;
  return `La ${detalle} ${opcion} del ${nombreProducto} está agotada. Tenemos: ${lista}. ${segunTrato(trato, "¿Cuál le sirve?", "¿Cuál te sirve?")}`;
}

/**
 * T-222: el producto se acabó del todo: sin tallas, sus unidades llegaron a 0;
 * con tallas, todas están en 0. Sin unidades cargadas (`stock` vacío) nunca
 * está agotado: la dueña no controla ese producto.
 */
export function productoAgotado(service: Service): boolean {
  const mapa = stockPorOpcionDe(service);
  if (mapa) return Object.values(mapa).every((n) => n <= 0);
  return service.stock !== undefined && service.stock <= 0;
}

/** T-222: "Uy, la Bandeja paisa se nos agotó por ahora 🙏 ¿Le ofrezco otra cosa?" (sin artículo: no se sabe el género). */
export function respuestaProductoAgotado(nombreProducto: string, trato: Trato = "usted"): string {
  return `Uy, ${nombreProducto} se nos agotó por ahora 🙏 ${segunTrato(trato, "¿Le ofrezco otra cosa?", "¿Te ofrezco otra cosa?")}`;
}
