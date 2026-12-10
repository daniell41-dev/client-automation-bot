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
import { registrarFallaInventario } from "@/core/storage/salud-inventario";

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

/**
 * T-224: si el producto controla unidades y cómo. En memoria (después de
 * `conUnidades`, o en un catálogo guardado antes de T-224) se deduce de los
 * números: con unidades por talla, "porOpcion"; con un total, "total". Sin
 * números, de la marca `unidades` que guarda la config. `null` = sin control.
 */
export function controlDeUnidades(service: Service): "total" | "porOpcion" | null {
  if (service.stockPorOpcion !== undefined || service.stock !== undefined) {
    return stockPorOpcionDe(service) ? "porOpcion" : service.stock !== undefined ? "total" : null;
  }
  if (service.unidades === "porOpcion") return detallesDe(service).length === 1 ? "porOpcion" : "total";
  return service.unidades === "total" ? "total" : null;
}

/** T-224: las claves de `inventario` de un producto: el total y, por talla, una por opción. */
export function clavesDeUnidades(service: Service): string[] {
  const control = controlDeUnidades(service);
  if (!control) return [];
  const opciones = control === "porOpcion" ? detallesDe(service)[0].opciones : [];
  return [claveStock(service.id), ...opciones.map((o) => claveStock(service.id, o))];
}

/**
 * Las filas de `inventario` de un producto según los números que trae EN
 * MEMORIA (lo que muestra el editor, o lo que trae un archivo importado): el
 * total y una por talla. Sin números no hay filas: nunca se inventa un 0.
 */
export function filasDeStock(service: Service): { clave: string; stock: number }[] {
  if (service.stock === undefined && service.stockPorOpcion === undefined) return [];
  const mapa = stockPorOpcionDe(service);
  if (mapa) {
    const total = Object.values(mapa).reduce((a, b) => a + b, 0);
    return [
      { clave: claveStock(service.id), stock: total },
      ...Object.entries(mapa).map(([opcion, stock]) => ({ clave: claveStock(service.id, opcion), stock })),
    ];
  }
  return service.stock === undefined ? [] : [{ clave: claveStock(service.id), stock: service.stock }];
}

/**
 * T-224: el producto como se guarda en `negocios.config`: sin números (viven
 * en `inventario`) y con la marca de si controla unidades. Así nunca hay dos
 * lugares que digan cuántas quedan.
 */
export function sinNumeros(service: Service): Service {
  const control = controlDeUnidades(service);
  const resto = { ...service };
  delete resto.stock;
  delete resto.stockPorOpcion;
  delete resto.unidades;
  return control ? { ...resto, unidades: control } : resto;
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
    // T-224: por la marca de control, no por los números: la config guardada
    // ya no los trae (viven en `inventario`) y sin esto la talla no se descontaba.
    const service = services.find((s) => s.id === item.serviceId);
    const opciones = service && controlDeUnidades(service) === "porOpcion" ? detallesDe(service)[0].opciones : [];
    if (item.variante !== undefined && opciones.some((o) => doblar(o) === doblar(item.variante!))) {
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

/** T-224: todas las claves de `inventario` de un catálogo (para leerlas en una sola llamada). */
export function clavesDelCatalogo(services: Service[]): string[] {
  return services.flatMap(clavesDeUnidades);
}

/**
 * T-224: el catálogo con las unidades reales de `inventario` (`filas`: clave →
 * unidades). Es como TODO lee las unidades: la IA, el motor sin IA y el editor
 * del portal. Una talla sin fila vale lo que traía un catálogo de antes de
 * T-224 (que todavía no se volvió a guardar) o 0: con control de unidades, lo
 * que no se sabe que hay no se ofrece. La marca `unidades` se quita: en
 * memoria el control se lee de los números (ver `controlDeUnidades`).
 */
export function conUnidades<T extends Pick<BusinessConfig, "services">>(config: T, filas: Record<string, number>): T {
  return {
    ...config,
    services: config.services.map((s) => {
      const control = controlDeUnidades(s);
      if (!control) return s;
      const resto = { ...s };
      delete resto.unidades;
      if (control === "porOpcion") {
        const previo = stockPorOpcionDe(s);
        const mapa = Object.fromEntries(
          detallesDe(s)[0].opciones.map((o) => [o, filas[claveStock(s.id, o)] ?? previo?.[o] ?? 0]),
        );
        return { ...resto, stockPorOpcion: mapa, stock: Object.values(mapa).reduce((a, b) => a + b, 0) };
      }
      return { ...resto, stock: filas[claveStock(s.id)] ?? s.stock ?? 0 };
    }),
  };
}

/**
 * T-198/T-222/T-224: el catálogo con las unidades que QUEDAN, para la IA y el
 * motor sin IA en cada mensaje. Si el inventario falla, devuelve el catálogo
 * como estaba: mejor responder sin saber las unidades que no responder.
 */
export async function conStockReal(
  config: BusinessConfig,
  inventario: Pick<InventoryRepository, "getStock">,
  negocio: string,
): Promise<BusinessConfig> {
  const claves = clavesDelCatalogo(config.services);
  if (claves.length === 0) return config;
  try {
    return conUnidades(config, await inventario.getStock(negocio, claves));
  } catch (err) {
    // T-226: el asistente responde sin las unidades reales; el monitor se entera.
    registrarFallaInventario("leer las unidades para el asistente", err);
    return config;
  }
}

/**
 * T-224: guarda en `inventario` las unidades de un catálogo, en UNA sola
 * operación (o todas o ninguna). Se escriben:
 * - las claves que la dueña tocó (`editadas`), con lo que escribió. Lo que no
 *   tocó no se pisa: las ventas lo siguen descontando aunque guarde otra cosa;
 * - con `editadas = "conNumeros"`, todas las que traen números (un archivo
 *   importado, la plantilla de un negocio nuevo: ahí cada número es un dato);
 * - las que todavía no tienen fila, para que todo producto con unidades tenga
 *   la suya (sin fila, el inventario no lo controla al confirmar un pedido).
 * Si una talla cambió, el total del producto (la suma) también se escribe.
 * Si algo falla, lanza: quien llama se lo dice a la dueña en vez de "Guardado".
 */
export async function guardarUnidades(
  inventario: Pick<InventoryRepository, "getStock" | "setStockMany">,
  negocio: string,
  services: Service[],
  editadas: ReadonlySet<string> | "conNumeros",
): Promise<void> {
  const filas = services.flatMap(filasDeStock);
  if (filas.length === 0) return;
  const existentes = await inventario.getStock(negocio, filas.map((f) => f.clave));
  const tocada = (clave: string) => editadas === "conNumeros" || editadas.has(clave);
  const totalesDeTallasTocadas = new Set(filas.filter((f) => esClaveDeOpcion(f.clave) && tocada(f.clave)).map((f) => f.clave.split(SEPARADOR)[0]));
  const aGuardar = filas.filter((f) => tocada(f.clave) || totalesDeTallasTocadas.has(f.clave) || !(f.clave in existentes));
  if (aGuardar.length > 0) await inventario.setStockMany(negocio, aGuardar);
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

/**
 * T-229: cuántas unidades quedan para lo que el cliente quiere anotar, o
 * `undefined` si alcanza (o si la dueña no controla unidades de ese producto).
 *
 * Por qué hace falta: la IA ve qué tallas tienen unidades, no cuántas, y en
 * una tienda con mensaje de cierre el pedido pasa a la dueña sin pasar por el
 * descuento del inventario. En el ensayo de la demo pidieron 2 de una talla
 * con 1 unidad y el pedido habría llegado así. Con talla elegida se mira esa
 * talla; sin talla (o sin unidades por talla), el total del producto, sumando
 * las otras líneas del mismo producto que ya están en el carrito.
 */
export function unidadesQueNoAlcanzan(
  service: Service,
  cantidad: number,
  opcion: string | undefined,
  otrasLineas: number,
): number | undefined {
  const mapa = stockPorOpcionDe(service);
  if (mapa && opcion !== undefined && mapa[opcion] !== undefined) {
    return cantidad > mapa[opcion] ? mapa[opcion] : undefined;
  }
  if (service.stock === undefined) return undefined;
  const quedan = Math.max(0, service.stock - otrasLineas);
  return cantidad > quedan ? quedan : undefined;
}

/**
 * T-229: "De la talla 12 del Jean recto solo nos queda 1 unidad. ¿Te la anoto?".
 * Ofrece lo que hay en vez de rechazar a secas: el cliente responde "sí" y la
 * IA anota esa cantidad (lee el número en este mensaje del historial).
 */
export function respuestaUnidadesNoAlcanzan(
  servicio: Service,
  opcion: string | undefined,
  quedan: number,
  nombreProducto: string,
  trato: Trato = "usted",
): string {
  const detalle = detallesDe(servicio)[0]?.nombre.toLowerCase() ?? "opción";
  const de = opcion !== undefined ? `De la ${detalle} ${opcion} del ${nombreProducto}` : `Del ${nombreProducto}`;
  if (quedan <= 0) return `${de} no nos quedan unidades por ahora. ${segunTrato(trato, "¿Le ofrezco otra cosa?", "¿Te ofrezco otra cosa?")}`;
  if (quedan === 1) return `${de} solo nos queda 1 unidad. ${segunTrato(trato, "¿Se la anoto?", "¿Te la anoto?")}`;
  return `${de} solo nos quedan ${quedan} unidades. ${segunTrato(trato, `¿Le anoto las ${quedan}?`, `¿Te anoto las ${quedan}?`)}`;
}
