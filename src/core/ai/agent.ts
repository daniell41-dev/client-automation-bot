/**
 * Orquestación del "modo agente": la IA decide QUÉ acciones corresponden al
 * turno (no solo reformula un borrador ya decidido por el motor). Cada
 * acción se VALIDA acá contra el catálogo/estado real antes de aplicarla —
 * la IA nunca escribe el lead directamente, solo propone.
 *
 * Devuelve `null` cuando el agente no pudo procesar el turno (JSON inválido
 * tras la cadena de respaldo, error de red): el llamador (`handleIncoming`)
 * cae al motor determinista para ESE mensaje. El bot nunca se cae por esto.
 */

import type {
  BusinessConfig,
  ConversationStage,
  ConversationTurn,
  IncomingMessage,
  Lead,
  OutgoingMessage,
  PersonaConfig,
  Service,
  Trato,
} from "@/core/types";
import type { AgentLeadState, AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import { RESPUESTA_SEGURA, revisarRespuestaIA } from "@/core/ai/filtro-respuesta";
import type { RespondResult } from "@/core/engine/responder";
import {
  ASK_DIRECCION,
  DEFAULT_ASK_CONFIRM_PEDIDO,
  PEDIDO_CONFIRM_OPTIONS,
  createLead,
} from "@/core/engine/responder";
import { render } from "@/core/engine/templating";
import { transition } from "@/core/engine/lead-state";
import {
  availableServices,
  isAffirmative,
  isGreeting,
  isMenuRequest,
  isResetRequest,
  looksLikeDate,
  matchEntrega,
  normalizeDateText,
  parseCantidad,
} from "@/core/engine/intake";
import { DEFAULT_TIMEZONE } from "@/core/timezone";
import { limpiarDatosCapturados } from "@/core/engine/session-lifecycle";
import { describirOrigen, registrarOrigen } from "@/core/engine/origen";
import { prometeCierre } from "@/core/ai/promete-cierre";
import { quitarTratamientoAdivinado, segunTrato, tratoDe } from "@/core/ai/trato";
import { productoCitado } from "@/core/engine/fotos-enviadas";
import { buscarProductos, recortarDescripcion, UMBRAL_CATALOGO_GRANDE } from "@/core/catalogo/buscar";
import { foldAccents } from "@/core/engine/text-normalize";
import { listaDeProductos, MAX_EN_LISTA } from "@/core/catalogo/lista";
import {
  detallesDe,
  leerDetalles,
  opcionesNoDichas,
  preguntaDetalles,
  respuestaDetalleInvalido,
} from "@/core/engine/detalles";
import { modoDelItem } from "@/core/engine/modo-item";
import { preciosMayorDe, unidadesPedido } from "@/core/engine/precios-mayor";
import {
  anotarCambio,
  elegirVariante,
  esAgregado,
  esDomicilio,
  faltaVariante,
  fijarCantidad,
  limpiarNota,
  lineasEntrega,
  nombreItem,
  pareceDireccion,
  quitarDelCarrito,
} from "@/core/engine/flows/pedido";
import { formatoPrecio, otrosPreciosDe } from "@/core/moneda";
import type { AgentAction } from "@/core/ai/agent-schema";
import {
  opcionesAgotadas,
  productoAgotado,
  respuestaOpcionAgotada,
  respuestaProductoAgotado,
  respuestaUnidadesNoAlcanzan,
  stockPorOpcionDe,
  unidadesQueNoAlcanzan,
} from "@/core/catalogo/stock-opcion";
import { cerradoParaPedidos, mensajeCerrado } from "@/core/engine/fuera-de-horario";
import {
  datosCompletos,
  mensajeDeCierre,
  RESPUESTA_CIERRE_RECIBIDO,
  RESPUESTA_CIERRE_RECIBIDO_TU,
  afirmaQuePasoElPedido,
  conMensajeDeCierre,
  recordatorioDatosCierre,
  sinPreguntasDeDatos,
  yaSeMandoMensajeCierre,
  type DatosCierre,
} from "@/core/engine/cierre-tienda";
import {
  configDePago,
  leerMonedaElegida,
  monedasDePago,
  resumenDelPedido,
  textoTotales,
  totalesPorMoneda,
} from "@/core/engine/moneda-pago";
import { totalPedido } from "@/core/engine/flows/pedido";
import type { CompraAnterior } from "@/core/engine/compras-anteriores";

/** T-105: respuesta cuando el negocio apagó los cambios en los productos. */
const SIN_CAMBIOS = "Por ahora preparamos los productos tal como están en el catálogo, no puedo anotar cambios 🙏";

/** T-105: lo que se suma cuando el cliente pidió AGREGAR algo (puede tener costo). */
const AVISO_AGREGADO = "Lo dejo anotado. Si lo que pidió agregar tiene costo adicional, el negocio se lo confirma 🙌";

/** Cuántos mensajes SEGUIDOS fuera de tema tolera el bot antes de cerrar la charla. */
const OFF_TOPIC_LIMIT = 3;

/** Mensaje de cierre cuando se llega al límite de mensajes fuera de tema. */
function buildClosingMessage(nombre: string | undefined): string {
  const saludo = nombre ? `${nombre}, ` : "";
  return `${saludo}fue un gusto conversar 😊 Si más adelante le interesa algún servicio, escríbame cuando quiera.`;
}

/**
 * Deriva la etapa "visible" del lead a partir de qué datos ya tiene — el
 * modo agente no sigue un guion de etapas fijo, pero el resto del sistema
 * (portal, detección de "recién confirmado" para agendar/avisar) sigue
 * leyendo `lead.stage`, así que se mantiene coherente con los datos reales.
 */
function deriveStage(lead: Lead, config: BusinessConfig): ConversationStage {
  if (!lead.serviceId) return "menu_enviado";
  if (!lead.name) return "esperando_nombre";
  const service = config.services.find((s) => s.id === lead.serviceId);
  // T-21: un ítem de modo "pedido" nunca pasa por entrega/fecha — sin esta
  // rama, `deriveStage` le pedía una fecha para siempre a quien elige un
  // producto (nunca hay `tentativeDate` que llenar en una venta).
  if (service && modoDelItem(service, config.catalogo) === "pedido") {
    return (lead.items?.length ?? 0) > 0 ? "carrito_abierto" : "esperando_cantidad";
  }
  if (config.pedidos?.enabled && !lead.entrega) return "esperando_entrega";
  if (!lead.tentativeDate) return "esperando_fecha";
  return "esperando_confirmacion";
}

function buildAgentInput(
  lead: Lead,
  config: BusinessConfig,
  persona: PersonaConfig,
  history: ConversationTurn[],
  message: string,
  now: Date,
  /** T-203: el producto de la foto que el cliente está citando. */
  citado?: string,
  /** T-238: lo que el cliente ya le compró al negocio. */
  compras?: CompraAnterior[],
): AgentTurnInput {
  // T-118: con un catálogo grande la IA ve solo lo que el buscador encontró
  // para este mensaje (más el carrito y lo recién mostrado), no los cientos.
  const disponibles = availableServices(config.services);
  const busqueda =
    disponibles.length > UMBRAL_CATALOGO_GRANDE
      ? buscarProductos(disponibles, {
          mensaje: message,
          anterioresCliente: history.filter((t) => t.role === "user").map((t) => t.text),
          anterioresAsistente: history.filter((t) => t.role === "assistant").map((t) => t.text),
          // T-203: el de la foto citada también, para que la IA lo tenga a la vista.
          enCarrito: [...(lead.items?.map((i) => i.serviceId) ?? []), ...(citado ? [citado] : [])],
        })
      : null;
  return {
    businessName: config.name,
    rubro: config.rubro,
    currency: config.currency,
    locale: config.locale,
    persona,
    knowledge: config.ai?.knowledge,
    reglas: config.ai?.reglas,
    services: (busqueda?.productos ?? disponibles).map((s) => ({
      id: s.id,
      name: s.name,
      // Con el catálogo recortado también se recortan las descripciones de
      // marketing: a la IA le sirve saber qué es, no el folleto entero.
      description: busqueda ? recortarDescripcion(s.description) : s.description,
      price: s.price,
      durationMinutes: s.durationMinutes,
      categoria: s.categoria,
      modo: modoDelItem(s, config.catalogo),
      referencia: s.referencia,
      color: s.color,
      ...(s.foto && { conFoto: true }),
      variantes: s.variantes,
      // T-123: ya resueltos (incluye `variantes` viejas como un solo detalle).
      ...(detallesDe(s).length > 0 && { detalles: detallesDe(s) }),
      ...(preciosMayorDe(s, config).length > 0 && { preciosMayor: preciosMayorDe(s, config) }),
      ...(otrosPreciosDe(s, config).length > 0 && { otrosPrecios: otrosPreciosDe(s, config) }),
      ...(opcionesAgotadas(s).length > 0 && { agotadas: opcionesAgotadas(s) }),
      ...(productoAgotado(s) && { agotado: true }),
      // T-229: cuántas quedan, para que la IA no prometa más de lo que hay.
      ...(s.stock !== undefined && { quedan: s.stock }),
      ...(stockPorOpcionDe(s) && { quedanPorOpcion: stockPorOpcionDe(s) }),
    })),
    ...(busqueda && {
      catalogoParcial: {
        total: disponibles.length,
        categorias: busqueda.categorias,
        sinResultados: busqueda.sinResultados,
      },
    }),
    horarios: config.horarios,
    ...(citado && config.services.some((s) => s.id === citado)
      ? { fotoCitada: { id: citado, nombre: nombreItem(config.services.find((s) => s.id === citado)!) } }
      : {}),
    ...(compras?.length && { comprasAnteriores: compras }),
    cierreTienda: !!config.pedidos?.mensajeCierre?.trim(),
    ...(config.pedidos?.mensajeCierre?.trim() && { mensajeCierre: config.pedidos.mensajeCierre.trim() }),
    tieneAgenda: disponibles.some((s) => modoDelItem(s, config.catalogo) !== "pedido"),
    tieneFotos: disponibles.some((s) => !!s.foto),
    ...(cerradoParaPedidos(config, now) && { cerradoHasta: cerradoParaPedidos(config, now)! }),
    pedidos: config.pedidos?.enabled
      ? {
          pregunta: config.pedidos.pregunta,
          opciones: config.pedidos.opciones,
          costoDomicilio: config.pedidos.costoDomicilio,
        }
      : undefined,
    lead: {
      name: lead.name,
      serviceId: lead.serviceId,
      tentativeDate: lead.tentativeDate,
      entrega: lead.entrega,
      direccion: lead.direccion,
      yaConfirmado: lead.stage === "datos_completos",
      // T-21/PR5: distinto de `yaConfirmado` — todavía no hay nada resuelto,
      // solo se está esperando el sí/no de la dueña.
      esperandoAprobacion: lead.stage === "esperando_aprobacion",
      offTopicCount: lead.offTopicCount ?? 0,
      ...monedaParaLaIA(lead, config),
      origen: lead.origen ? describirOrigen(lead.origen) : undefined,
      // T-21: se resuelve el nombre acá (no en el prompt) para que la IA no
      // tenga que cruzar `servicioId` contra el catálogo ella misma.
      items: lead.items?.map((i) => {
        const service = config.services.find((s) => s.id === i.serviceId);
        return {
          servicioId: i.serviceId,
          // T-104: con la talla en el nombre, la IA ve "Jean Ref 102 · Talla 30".
          nombre: service ? nombreItem(service, i.variante) : i.serviceId,
          cantidad: i.cantidad,
          ...(i.variante !== undefined && { variante: i.variante }),
          ...(i.nota !== undefined && { nota: i.nota }),
        };
      }),
    },
    tieneCatalogoPdf: Boolean(config.catalogoPdf),
    history,
    message,
    nowISO: now.toISOString(),
    timezone: config.timezone ?? DEFAULT_TIMEZONE,
  };
}

/**
 * T-48: el resumen que el cliente tiene que ver ANTES de que su pedido pase a
 * la dueña — productos, total, entrega y dirección — y la pregunta de
 * confirmación. Lo arma el motor, no la IA: en la primera prueba real el
 * agente se salteó el total y le dijo al cliente que el pedido ya estaba con
 * la dueña sin que el sistema lo hubiera registrado.
 */
/**
 * T-164/T-166: el total que la IA puede decir. Si el cliente dijo en qué
 * moneda paga, el de esa moneda; si no, el total en cada moneda posible (así
 * contesta "¿cuánto es?" sin inventar ni convertir).
 */
function monedaParaLaIA(lead: Lead, config: BusinessConfig): Pick<AgentLeadState, "pago" | "totales"> {
  const items = lead.items ?? [];
  if (items.length === 0) return {};
  if (lead.monedaPago && lead.monedaPago !== config.currency) {
    const enMoneda = configDePago(config, lead.monedaPago);
    const total = totalPedido(items, enMoneda.services, enMoneda, lead.entrega);
    return { pago: { moneda: lead.monedaPago, total: formatoPrecio(total, lead.monedaPago, config.locale) } };
  }
  if (lead.monedaPago) return {};
  const totales = totalesPorMoneda(items, config, lead.entrega);
  return totales.length > 1 ? { totales: textoTotales(totales, config.locale) } : {};
}

function resumenParaConfirmar(lead: Lead, config: BusinessConfig): string {
  // T-166: con el total en cada moneda, o solo en la que dijo el cliente.
  return [
    resumenDelPedido(lead.items ?? [], config, lead.entrega, lead.monedaPago),
    lineasEntrega(lead.entrega, lead.direccion),
    config.messages.askConfirmPedido ?? DEFAULT_ASK_CONFIRM_PEDIDO,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** T-218: cuando la IA dio un dato que no está en la ficha del producto (y el código lo frenó). */
export const RESPUESTA_DATO_NO_CARGADO = "Ese dato no lo tengo a la mano: se lo consulto a la tienda y le cuento 🙏";
const respuestaDatoNoCargado = (trato: Trato) =>
  segunTrato(trato, RESPUESTA_DATO_NO_CARGADO, "Ese dato no lo tengo a la mano: lo consulto con la tienda y te cuento 🙏");

/**
 * T-232: cuando la IA nombró un medio de pago que el negocio no recibe. Con
 * mensaje de cierre y algo en el carrito, ese mensaje (trae las formas de pago
 * de la tienda y pide los datos); si no, que se confirman al cerrar.
 */
function respuestaFormasDePago(lead: Lead, config: BusinessConfig): string {
  if (config.pedidos?.mensajeCierre?.trim() && (lead.items?.length ?? 0) > 0 && !faltaVariante(lead.items ?? [], config.services)) {
    return mensajeDeCierre(config, lead.items ?? []);
  }
  return segunTrato(tratoDe(config), "Las formas de pago se las confirmamos al cerrar su pedido 🙌", "Las formas de pago te las confirmamos al cerrar tu pedido 🙌");
}

/** T-214: la respuesta cuando el código habla por la IA y el cliente ya mandó todos sus datos de cierre. */
// T-223: el texto vive en `cierre-tienda.ts` porque el motor sin IA también lo usa.
export { RESPUESTA_CIERRE_RECIBIDO };
const respuestaCierreRecibido = (trato: Trato) => segunTrato(trato, RESPUESTA_CIERRE_RECIBIDO, RESPUESTA_CIERRE_RECIBIDO_TU);

/** T-214: lo que se pregunta en una tienda con mensaje de cierre cuando el código tiene que hablar por la IA. */
export const PREGUNTA_SEGUIR_CIERRE = "¿Desea agregar algo más a su pedido o le pido los datos para cerrarlo?";
const preguntaSeguirCierre = (trato: Trato) =>
  segunTrato(trato, PREGUNTA_SEGUIR_CIERRE, "¿Quieres agregar algo más a tu pedido o te pido los datos para cerrarlo?");

/** T-48: lo próximo que falta para poder cerrar el pedido, en el orden del motor guiado. */
export function preguntaQueFaltaPedido(lead: Lead, config: BusinessConfig): string {
  if (!(lead.items?.length ?? 0)) return "¿Qué le gustaría pedir y cuántas unidades?";
  const sinVariante = faltaVariante(lead.items ?? [], config.services);
  if (sinVariante) return preguntaVariante(sinVariante.service, tratoDe(config));
  // T-214: con mensaje de cierre no se pregunta modalidad, dirección ni nombre:
  // esos datos los pide el mensaje de la dueña. En el examen, cuando el filtro
  // descartó una respuesta de la IA, al cliente le llegó "¿Prefieres recogerlo
  // en la bodega o que te lo enviemos?" en plena tienda con cierre propio.
  if (config.pedidos?.mensajeCierre?.trim()) return preguntaSeguirCierre(tratoDe(config));
  if (config.pedidos?.enabled && !lead.entrega) return config.pedidos.pregunta;
  if (esDomicilio(lead.entrega) && !lead.direccion) return ASK_DIRECCION;
  return render(config.messages.askName, { nombre: "", servicio: "" });
}

/**
 * T-104: "¿En qué talla quiere el Jean clásico Ref 102? Tenemos: 28, 30, 32."
 * Lo arma el motor con las opciones reales: la IA no puede ofrecer una talla
 * que el negocio no tiene.
 */
function preguntaVariante(service: Service, trato: Trato = "usted"): string {
  // T-123: con varios detalles pregunta todos juntos (ver `detalles.ts`).
  // T-219: solo las tallas con unidades, igual que el motor sin IA.
  return preguntaDetalles(service, nombreItem(service), trato, opcionesAgotadas(service));
}

/**
 * T-50: la opción de entrega que el cliente nombró textualmente. Más estricta
 * que `matchEntrega` (que también acepta "1"/"2" y palabras sueltas cortas):
 * acá no hay una pregunta pendiente que dé contexto a un número.
 */
function matchEntregaExplicita(texto: string, opciones: string[]): string | undefined {
  const elegida = matchEntrega(texto, opciones);
  return elegida && !/^\s*\d+\s*$/.test(texto) ? elegida : undefined;
}

/**
 * T-52: la cantidad que el cliente puso JUSTO antes del producto ("dos
 * bandejas", "2 de bandeja", "una bandeja"). No sirve buscar el primer
 * número del mensaje: en "una bandeja a la Av 7 # 5-68" eso daba 7 bandejas.
 */
export function cantidadPegadaAlProducto(texto: string, nombreProducto: string): number | undefined {
  const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabra = sinTildes(nombreProducto).split(/\s+/).find((w) => w.length >= 3);
  if (!palabra) return undefined;
  const raiz = palabra.replace(/(es|s)$/, "");
  const m = sinTildes(texto).match(new RegExp(`(\\d{1,3}|[a-z]+)\\s+(?:de\\s+)?${raiz}`));
  return m ? parseCantidad(m[1]) : undefined;
}

/**
 * T-62: ¿el cliente está pidiendo corregir lo anotado o empezar de cero?
 * ("no, yo no pedí eso", "cambié de idea", "cancelá todo", "empezar de
 * nuevo", "me equivoqué"). Es la condición para aceptar un "reiniciar" de la IA.
 */
export function pideCorregirOEmpezar(texto: string): boolean {
  const t = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return (
    isResetRequest(texto) ||
    // "no pedí eso", "yo no he pedido nada", "ese no es mi nombre", "no quiero eso".
    // Sin un "no, eso es todo" (cierre normal del carrito) por el medio.
    /\bno\s+(he\s+)?(pedi\w*|ordene\w*)/.test(t) ||
    /\b(ese|esa|eso)\s+no\s+(es|era)\b|\bno\s+(es|era)\s+(mi|lo que)\b/.test(t) ||
    /\bno\s+quiero\s+(eso|esa|ese|nada de eso)\b/.test(t) ||
    // "solo pedí la prueba": corrige el carrito anotado.
    /\bsolo\s+(pedi|quiero|queria)\b/.test(t) ||
    /\b(cancel\w*|cambi\w* de idea|equivoq\w*|equivoc\w*|borr\w*|olvid\w*|de nuevo|desde cero|otra vez|reinici\w*)\b/.test(t)
  );
}

/** Solo los dígitos, para comparar "300 123 4567" con "3001234567". */
function soloDigitos(texto: string): string {
  return texto.replace(/\D/g, "");
}

/**
 * T-51: ¿la IA escribió un número de cuenta o de teléfono que el negocio no
 * cargó? En la tercera prueba real inventó "Nequi o Bancolombia al
 * 3123456789". Mandarle plata a un número inventado es el peor error posible
 * de este bot, así que no se confía en el prompt: cualquier secuencia de 7 o
 * más dígitos (sin contar precios con "$") tiene que ser una cuenta real.
 */
export function inventaDatosDePago(texto: string, config: BusinessConfig): boolean {
  const permitidos = new Set(
    [
      ...(config.pagos?.cuentas ?? []).map((c) => c.numero),
      config.pagos?.datosPago?.nequi,
      config.pagos?.telefonoDestino,
    ]
      .filter((n): n is string => Boolean(n))
      .map(soloDigitos),
  );
  const sinPrecios = texto.replace(/\$\s?[\d.,]+/g, "");
  const candidatos = sinPrecios.match(/\d[\d\s.-]{5,}\d/g) ?? [];
  return candidatos
    .map(soloDigitos)
    .filter((d) => d.length >= 7)
    .some((d) => !permitidos.has(d));
}

/** T-48: ¿cambió algo de lo que el cliente ya vio en el resumen? Si cambió, se le vuelve a mostrar. */
function cambioElPedido(antes: Lead | null, ahora: Lead): boolean {
  if (!antes) return true;
  return (
    JSON.stringify(antes.items ?? []) !== JSON.stringify(ahora.items ?? []) ||
    antes.entrega !== ahora.entrega ||
    antes.direccion !== ahora.direccion ||
    // T-164: si cambió la moneda, el total del resumen ya no es el que vio.
    (antes.monedaPago ?? null) !== (ahora.monedaPago ?? null)
  );
}

/**
 * Procesa un mensaje en modo agente. Devuelve `null` si la IA no pudo
 * procesar el turno (para que `handleIncoming` caiga al motor determinista).
 */
export async function runAgentTurn(
  existing: Lead | null,
  message: IncomingMessage,
  config: BusinessConfig,
  llm: ILLMProvider,
  persona: PersonaConfig,
  history: ConversationTurn[],
  now: Date,
  /** T-238: lo que el cliente ya le compró al negocio (ver `compras-anteriores.ts`). */
  compras?: CompraAnterior[],
): Promise<RespondResult | null> {
  const lead: Lead = existing ? { ...existing } : createLead(message, now);
  // T-120: un lead que ya existía (de antes de T-120, o que escribió primero
  // por su cuenta) también toma el anuncio — y la IA lo ve en ESTE turno.
  registrarOrigen(lead, message.origen);
  lead.lastInboundAt = message.timestamp;
  lead.updatedAt = now.toISOString();

  // "cancelar" / "reiniciar" / "empezar de nuevo": se limpia ANTES de llamar
  // a la IA, así el agente ve un estado en blanco y responde en consecuencia
  // (mismo comportamiento que el motor determinista, sin gastar la decisión
  // en algo que ya es explícito).
  const pidioReinicioExplicito = isResetRequest(message.text);
  if (pidioReinicioExplicito) limpiarDatosCapturados(lead);

  let wasAlreadyConfirmed = !pidioReinicioExplicito && existing?.stage === "datos_completos";
  // T-21/PR5: un pedido ya confirmado por el CLIENTE pero todavía esperando
  // el sí/no de la dueña es sticky igual que `wasAlreadyConfirmed` — sin
  // esto, el siguiente mensaje del cliente re-derivaba el stage y lo hacía
  // volver a "carrito_abierto" como si nunca hubiera confirmado nada.
  let wasAwaitingApproval = !pidioReinicioExplicito && existing?.stage === "esperando_aprobacion";
  const offTopicCountBefore = lead.offTopicCount ?? 0;

  // T-203: si el cliente responde citando una foto que le mandó el asistente, ese es el producto.
  const citado = productoCitado(history, message.respondeA);
  // T-238: si el cliente pidió empezar de cero, igual sigue siendo el mismo
  // cliente: lo que compró antes no se borra con el pedido en curso.
  const input = buildAgentInput(lead, config, persona, history, message.text, now, citado, compras);
  // T-118: lo que el buscador no encontró queda en el registro, para ver qué
  // se le escapa (sin el teléfono del cliente: solo el negocio y la búsqueda).
  if (input.catalogoParcial?.sinResultados) {
    console.log(`[Catalogo] búsqueda sin resultados en ${config.slug}: "${message.text.slice(0, 80)}"`);
  }

  let aiResult;
  try {
    aiResult = await llm.runAgent(input);
  } catch (err) {
    const esTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    const motivo = esTimeout ? "se agotó el tiempo de espera" : String(err);
    console.error(`[Agent] runAgent falló (${motivo}), cae al motor determinista`);
    return null;
  }
  if (!aiResult) {
    // El proveedor (o toda la cadena de respaldo) no devolvió un JSON válido.
    // El motivo exacto ya se logueó en `openai-compatible.ts`/`resilient.ts`;
    // acá solo se deja constancia de la consecuencia (cae al motor determinista).
    console.error("[Agent] la IA no devolvió un turno válido, cae al motor determinista");
    return null;
  }

  // La IA detectó que los datos guardados no corresponden ("yo no pedí
  // nada", "cambié de idea"). Se limpia ANTES de aplicar el resto de las
  // acciones, para que un `elegir_servicio` del MISMO turno sobreviva.
  // T-62: solo si el mensaje del cliente lo pide. En la prueba real, con
  // Gemini caído por timeout, el modelo de respaldo declaró "reiniciar" en
  // CADA mensaje ("Dame un plato de prueba" incluido) y borraba el pedido en
  // curso. Borrar datos del cliente es irreversible: no se confía en la IA.
  if (aiResult.acciones.some((a) => a.tipo === "reiniciar") && pideCorregirOEmpezar(message.text)) {
    limpiarDatosCapturados(lead);
    wasAlreadyConfirmed = false;
    wasAwaitingApproval = false;
  }

  // T-50: la modalidad se aplica ANTES que la dirección aunque la IA las
  // mande al revés — la dirección solo se guarda si ya se sabe que es a
  // domicilio, y en la prueba real se perdían las dos (y con ellas el
  // resumen con el total, que solo aparece con el pedido completo).
  const ORDEN_ACCIONES: Partial<Record<string, number>> = { guardar_modalidad: -1 };
  const ordenadas = [...aiResult.acciones].sort(
    (a, b) => (ORDEN_ACCIONES[a.tipo] ?? 0) - (ORDEN_ACCIONES[b.tipo] ?? 0),
  );
  // T-221: cerrado (y el negocio no toma pedidos fuera de horario). Las
  // instrucciones ya se lo dicen a la IA, pero no se confía en eso: lo que
  // anota o confirma un pedido se descarta, y el cliente lee a qué hora abre.
  // "confirmar" solo cuenta si es de un pedido: una cita para otro día se agenda igual.
  const abreA = cerradoParaPedidos(config, now);
  const esPedidoEnCurso = (lead.items?.length ?? 0) > 0 || ordenadas.some((a) => a.tipo === "guardar_cantidad");
  const esDePedido = (a: (typeof ordenadas)[number]) =>
    a.tipo === "guardar_cantidad" ||
    a.tipo === "pedir_datos_cierre" ||
    a.tipo === "datos_cierre" ||
    (a.tipo === "confirmar" && esPedidoEnCurso);
  const pedidoFrenado = abreA !== null && ordenadas.some(esDePedido);
  const acciones = pedidoFrenado ? ordenadas.filter((a) => !esDePedido(a)) : ordenadas;

  let sawOffTopic = false;
  // T-104: producto al que la IA le quiso anotar una opción que no existe.
  let varianteRechazada: { servicio: Service; texto: string } | undefined;
  let opcionAgotada: { servicio: Service; opcion: string } | undefined;
  // T-222: producto que se acabó del todo y la IA quiso anotar igual.
  let agotadoPedido: Service | undefined;
  // T-229: pidió más unidades de las que quedan (en esa talla o en total).
  let noAlcanza: { servicio: Service; opcion?: string; quedan: number } | undefined;
  for (const accion of acciones) {
    switch (accion.tipo) {
      case "elegir_servicio": {
        const servicio = availableServices(config.services).find(
          (s) => s.id === accion.servicioId,
        );
        if (servicio) {
          lead.serviceId = servicio.id;
          if (lead.state === "nuevo") lead.state = "interesado";
        }
        break;
      }
      case "guardar_nombre": {
        const nombre = accion.nombre.trim();
        // Defensa extra: aunque la IA se equivoque, un saludo/pedido de
        // menú/reinicio nunca se guarda como si fuera el nombre real.
        const pareceNombreReal =
          nombre.length > 0 &&
          nombre.length <= 80 &&
          !isGreeting(nombre) &&
          !isMenuRequest(nombre) &&
          !isResetRequest(nombre);
        if (pareceNombreReal) lead.name = nombre;
        break;
      }
      case "guardar_modalidad": {
        if (config.pedidos?.enabled) {
          const opciones = config.pedidos.opciones;
          const matched =
            opciones.find((o) => o === accion.modalidad) ??
            matchEntrega(accion.modalidad, opciones);
          if (matched) lead.entrega = matched;
        }
        break;
      }
      case "guardar_direccion": {
        // T-50: dar una dirección ES elegir domicilio. Si la IA no declaró la
        // modalidad, se toma la opción de domicilio del negocio en vez de
        // tirar la dirección y volver a preguntar algo que el cliente ya dijo.
        if (!lead.entrega && config.pedidos?.enabled && pareceDireccion(accion.direccion)) {
          const opcionDomicilio = config.pedidos.opciones.find((o) => esDomicilio(o));
          if (opcionDomicilio) lead.entrega = opcionDomicilio;
        }
        // T-36: solo vale para un pedido a domicilio, y con la misma guarda
        // que el motor guiado — un "ok" no es una dirección.
        if (esDomicilio(lead.entrega) && pareceDireccion(accion.direccion)) {
          lead.direccion = accion.direccion.trim();
        }
        break;
      }
      case "guardar_fecha": {
        // Misma guarda que el motor determinista: solo se guarda si REALMENTE
        // parece una fecha (ver docs/12-comprension-del-cliente.md).
        const fecha = normalizeDateText(accion.fecha);
        if (fecha && looksLikeDate(fecha)) lead.tentativeDate = fecha;
        break;
      }
      case "guardar_cantidad": {
        // T-21: solo se acepta contra un ítem real Y de modo "pedido" — la
        // IA no puede cargarle "cantidad" a algo que se agenda (misma
        // validación contra el catálogo real que el resto de las acciones).
        const servicio = availableServices(config.services).find(
          (s) => s.id === accion.servicioId,
        );
        const cantidad = Math.round(accion.cantidad);
        // T-222: un producto agotado no se anota aunque la IA lo declare; el
        // inventario lo frenaría recién al confirmar, con el cliente ya decidido.
        if (servicio && productoAgotado(servicio) && cantidad > 0) {
          agotadoPedido = servicio;
          break;
        }
        if (servicio && modoDelItem(servicio, config.catalogo) === "pedido" && cantidad > 0) {
          // T-104: si el producto tiene opciones, la que mandó la IA tiene
          // que ser una de ellas. Una talla inexistente no se anota (ni se
          // cambia a la más parecida): el motor le dice al cliente cuáles hay.
          // Sin talla todavía, la línea entra igual y el motor la pregunta
          // antes del resumen (ver `faltaVariante`).
          let variante: string | undefined;
          if (detallesDe(servicio).length > 0 && accion.variante !== undefined) {
            variante = elegirVariante(servicio, accion.variante);
            if (variante === undefined) {
              varianteRechazada = { servicio, texto: accion.variante };
              break;
            }
            // T-201: una talla agotada según el Catálogo (0 o vacía) no se
            // anota aunque la IA la declare. No se espera al inventario: una
            // talla que la dueña dejó vacía puede no tener todavía su fila ahí.
            if (opcionesAgotadas(servicio).includes(variante)) {
              opcionAgotada = { servicio, opcion: variante };
              break;
            }
            // T-109: una opción que el cliente no dijo (la IA la arrastró de
            // otra línea) no se anota: se pregunta solo esa, con lo que sí dijo.
            const enCarrito = (lead.items ?? [])
              .filter((i) => i.serviceId === servicio.id && i.variante !== undefined)
              .map((i) => i.variante as string);
            const noDichas = opcionesNoDichas(
              servicio,
              variante,
              message.text,
              history.filter((t) => t.role === "user").slice(-4).map((t) => t.text),
              enCarrito,
            );
            if (noDichas.length > 0) {
              const dichas = leerDetalles(servicio, variante).encontrados.filter(
                (e) => !noDichas.some((n) => n.nombre === e.nombre),
              );
              varianteRechazada = { servicio, texto: dichas.map((e) => e.opcion).join(" ") };
              break;
            }
          }
          // T-229: no se anota más de lo que queda. El cierre de la tienda no
          // pasa por el descuento del inventario: si se anotara, el pedido le
          // llegaría a la dueña sin poder cumplirse.
          const otrasLineas = (lead.items ?? [])
            .filter((i) => i.serviceId === servicio.id && i.variante !== variante)
            .reduce((total, i) => total + i.cantidad, 0);
          const quedan = unidadesQueNoAlcanzan(servicio, cantidad, variante, otrasLineas);
          if (quedan !== undefined) {
            noAlcanza = { servicio, opcion: variante, quedan };
            break;
          }
          lead.items = fijarCantidad(lead.items, servicio.id, cantidad, variante);
          if (lead.state === "nuevo") lead.state = "interesado";
        }
        break;
      }
      case "quitar_producto": {
        const servicio = config.services.find((s) => s.id === accion.servicioId);
        const variante =
          servicio && accion.variante !== undefined ? elegirVariante(servicio, accion.variante) : undefined;
        lead.items = quitarDelCarrito(lead.items, accion.servicioId, variante);
        if (!lead.items?.length) lead.items = undefined;
        if (lead.serviceId === accion.servicioId) lead.serviceId = lead.items?.[0]?.serviceId;
        break;
      }
      case "fuera_de_contexto":
        sawOffTopic = true;
        break;
      case "anotar_cambio":
        break; // T-105: se aplica después, cuando el carrito ya tiene todo lo de este turno
      case "mostrar_productos":
      case "mostrar_foto":
        break; // T-152/T-203: se arman al final, con la respuesta ya decidida
      case "reiniciar":
        break; // ya se aplicó arriba, antes del resto de las acciones
      case "confirmar":
        break; // se procesa después de aplicar el resto de las acciones
    }
  }

  // T-185: el asistente pidió el nombre, el cliente contestó "Valero" y la IA
  // no lo guardó (le pareció un apellido y pidió "su nombre real"); después
  // del "Sí" volvió a preguntar "¿a nombre de quién?". Si la respuesta a esa
  // pregunta es claramente un nombre, se guarda aunque la IA no lo declare.
  if (!lead.name && !acciones.some((a) => a.tipo === "guardar_nombre" || a.tipo === "reiniciar")) {
    const ultimaDelAsistente = [...history].reverse().find((t) => t.role === "assistant")?.text ?? "";
    const nombre = nombreComoRespuesta(message.text);
    if (nombre && PIDE_NOMBRE.test(foldAccents(ultimaDelAsistente).toLowerCase())) lead.name = nombre;
  }

  // T-197: el carrito cambia SOLO con lo que la IA declara (guardar_cantidad,
  // quitar_producto). Antes había dos redes (T-51 y T-54) que metían al
  // carrito cualquier producto elegido o nombrado: en la demo, "Basado en esta
  // referencia R0002 qué tipo de tela tiene" (sin "?") y "¿La R0002 la
  // tienen?" terminaron con la R0002 en el pedido sin que la pidieran. Si la
  // IA no anota un pedido de verdad, el cliente lo ve en el resumen y lo
  // corrige; un producto que no pidió, en cambio, le llega a la dueña.

  // T-105: los cambios a un producto ("sin arroz") se anotan al final, con
  // el carrito ya armado: en "un bistec sin salsa" la IA puede mandar la nota
  // antes que la cantidad.
  // La nota no toca el precio (el total lo sigue calculando el sistema) y
  // pasa por el mismo filtro que el texto de la IA (T-98): un "sin costo" o
  // un "$1.000" no llegan al resumen ni al aviso de la dueña.
  const aceptaCambios = config.ai?.cambiosEnProductos !== false;
  let cambioRechazado = false;
  let cambioAgregado = false;
  for (const accion of acciones) {
    if (accion.tipo !== "anotar_cambio") continue;
    if (!aceptaCambios) {
      cambioRechazado = true;
      continue;
    }
    if (!lead.items?.some((i) => i.serviceId === accion.servicioId)) continue;
    const nota = limpiarNota(accion.nota);
    if (!nota || !revisarRespuestaIA(nota, config).ok) {
      if (nota) console.warn("[Agent] nota de cambio descartada por el filtro:", JSON.stringify(nota));
      continue;
    }
    const servicio = config.services.find((s) => s.id === accion.servicioId);
    const variante =
      servicio && accion.variante !== undefined ? elegirVariante(servicio, accion.variante) : undefined;
    lead.items = anotarCambio(lead.items, accion.servicioId, nota, variante);
    if (esAgregado(nota)) cambioAgregado = true;
  }

  // T-50: si el cliente nombró la modalidad ("domicilio por favor") y la IA
  // no la declaró, se toma del mensaje — misma comparación que usa el motor
  // guiado. Solo con un pedido en curso, para no confundir una pregunta suelta.
  if (config.pedidos?.enabled && !lead.entrega && (lead.items?.length ?? 0) > 0) {
    const elegida = matchEntregaExplicita(message.text, config.pedidos.opciones);
    if (elegida) lead.entrega = elegida;
  }

  const hadNewServiceSelection = aiResult.acciones.some((a) => a.tipo === "elegir_servicio");
  if (wasAlreadyConfirmed && hadNewServiceSelection) {
    // Nueva reserva/pedido tras uno ya confirmado (cliente que vuelve a pedir
    // algo más): se conserva el nombre, se limpia lo del anterior — la
    // fecha/carrito viejo no aplican a este ítem nuevo (T-21: "pedir de
    // nuevo" es un pedido NUEVO, no un agregado al ya entregado).
    lead.tentativeDate = undefined;
    lead.entrega = undefined;
    lead.direccion = undefined;
    lead.items = undefined;
    if (lead.monedaPago) lead.monedaPago = null; // T-164
  }

  // T-53: con carrito, es un pedido aunque la IA nunca haya declarado
  // `elegir_servicio` (cuarta prueba real: solo mandó `guardar_cantidad`, el
  // pedido no se reconocía como tal y nunca aparecía el resumen con el total).
  if (!lead.serviceId && lead.items?.length) lead.serviceId = lead.items[0].serviceId;
  const servicioElegido = config.services.find((s) => s.id === lead.serviceId);
  const esPedido =
    (lead.items?.length ?? 0) > 0 ||
    (!!servicioElegido && modoDelItem(servicioElegido, config.catalogo) === "pedido");

  // T-166: la moneda NO se pregunta (el resumen trae el total en cada una y
  // la moneda sale del comprobante). Si el cliente la dice por su cuenta, la
  // lee el código (la IA no la decide) y el resumen y las cuentas salen solo
  // en esa. Si el carrito cambió y ya no sirve (un producto sin precio en
  // ella), se olvida y vuelven todas.
  const monedasPosibles = esPedido ? monedasDePago(lead.items ?? [], config, lead.entrega) : [config.currency];
  if (lead.monedaPago && !monedasPosibles.includes(lead.monedaPago)) lead.monedaPago = null;
  if (monedasPosibles.length > 1) {
    const elegida = leerMonedaElegida(message.text, monedasPosibles);
    if (elegida) lead.monedaPago = elegida;
  }

  const declaroConfirmar = acciones.some((a) => a.tipo === "confirmar");
  // T-205: con mensaje de cierre, un pedido no se cierra con resumen y
  // "¿confirma?": se cierra con los datos del cliente y el aviso a la dueña.
  const cierreTienda = esPedido && !!config.pedidos?.mensajeCierre?.trim();
  const datosDeCierre = acciones.find((a) => a.tipo === "datos_cierre");
  if (cierreTienda && datosDeCierre) {
    if (datosDeCierre.nombre) lead.name = datosDeCierre.nombre.trim();
    if (datosDeCierre.direccion) lead.direccion = datosDeCierre.direccion.trim();
  }
  // T-205: con los datos completos, el pedido pasa a la dueña (en `handle.ts`).
  let cierreCompleto: DatosCierre | undefined;
  if (cierreTienda && datosDeCierre && (lead.items?.length ?? 0) > 0) {
    const datos: DatosCierre = {
      nombre: datosDeCierre.nombre ?? lead.name ?? undefined,
      telefono: datosDeCierre.telefono,
      direccion: datosDeCierre.direccion ?? lead.direccion ?? undefined,
      formaPago: datosDeCierre.formaPago,
    };
    if (datosCompletos(datos)) cierreCompleto = datos;
  }
  // Un pedido no tiene fecha: alcanza con el nombre y el carrito, más (T-36)
  // la modalidad si el negocio la usa y la dirección si es a domicilio — un
  // pedido a domicilio sin dirección no se puede entregar.
  const pedidoCompleto =
    esPedido &&
    !!lead.name &&
    (lead.items?.length ?? 0) > 0 &&
    // T-104: cada producto con tallas tiene que tener su talla elegida.
    !faltaVariante(lead.items ?? [], config.services) &&
    (!config.pedidos?.enabled || !!lead.entrega) &&
    (!esDomicilio(lead.entrega) || !!lead.direccion);
  const listoParaConfirmar = esPedido
    ? pedidoCompleto && !cierreTienda
    : !!lead.name &&
      !!lead.serviceId &&
      !!lead.tentativeDate &&
      (!config.pedidos?.enabled || !!lead.entrega);

  // T-48: un pedido solo pasa a la dueña si el cliente dijo que sí DESPUÉS
  // de ver el resumen con el total (el turno anterior quedó en
  // `esperando_confirmacion` y desde entonces no cambió nada). Si la IA
  // declara "confirmar" antes, se muestra el resumen en vez de confirmar.
  const resumenYaVisto =
    !pidioReinicioExplicito && existing?.stage === "esperando_confirmacion" && !cambioElPedido(existing, lead);
  // Un "sí" al resumen confirma aunque la IA se olvide de declararlo: es la
  // respuesta exacta a la pregunta que hizo el motor.
  const confirmarPedido =
    declaroConfirmar || (esPedido && resumenYaVisto && isAffirmative(message.text));
  let mostrarResumen = false;
  let preguntarFaltante = false;

  if (
    esPedido &&
    listoParaConfirmar &&
    !wasAlreadyConfirmed &&
    !wasAwaitingApproval &&
    (!confirmarPedido || !resumenYaVisto)
  ) {
    lead.stage = "esperando_confirmacion";
    // Si ya lo vio y solo preguntó algo, no se le repite el resumen.
    mostrarResumen = !resumenYaVisto;
  } else if (confirmarPedido && listoParaConfirmar && !wasAlreadyConfirmed && !wasAwaitingApproval) {
    if (esPedido) {
      // T-21/PR5: NO pasa a "pagado" todavía — el estado sigue "interesado"
      // hasta que la dueña acepte o rechace (`handle.ts` es quien descuenta
      // el stock y le manda el aviso justo en esta transición).
      lead.stage = "esperando_aprobacion";
    } else {
      lead.state = transition(lead.state, "agendado");
      lead.stage = "datos_completos";
    }
  } else if (wasAlreadyConfirmed && !hadNewServiceSelection) {
    lead.stage = "datos_completos"; // sticky: ya se confirmó, no se re-deriva
  } else if (wasAwaitingApproval) {
    // T-21/PR5: sticky SIN excepción — mientras se espera la respuesta de la
    // dueña, ni un "sí" ni mencionar otro producto cambian nada (mismo
    // criterio que el bloque `esperando_aprobacion` del motor determinista).
    lead.stage = "esperando_aprobacion";
  } else {
    lead.stage = deriveStage(lead, config);
    // T-48: la IA quiso cerrar un pedido al que le falta algo. Su respuesta
    // seguramente dice que ya se lo pasó a la dueña, y no es cierto.
    preguntarFaltante = esPedido && confirmarPedido && !cierreTienda;
  }

  let respuestaFinal = aiResult.respuesta;
  let opciones: string[] | undefined;
  // T-98: además de las cuentas inventadas (T-51), se revisa que el texto no
  // prometa precios o descuentos que el negocio no tiene ni deje ver las
  // instrucciones. Es la defensa contra la inyección de prompt sobre lo
  // único que la IA manda directo al cliente: su texto.
  // T-217: un total por una cantidad que dijo el cliente (en este mensaje o en
  // los anteriores) o por las unidades del carrito no es un precio inventado.
  const cantidadesDichas = [message.text, ...history.filter((t) => t.role === "user").slice(-4).map((t) => t.text)]
    .flatMap((t) => (t.match(/\b\d{1,4}\b/g) ?? []).map(Number))
    .concat(unidadesPedido(lead.items ?? []));
  // T-218: los porcentajes que escribió el cliente ("¿es 100% algodón?") se
  // pueden repetir como dato de la prenda, nunca como descuento.
  const porcentajesCliente = [message.text, ...history.filter((t) => t.role === "user").slice(-4).map((t) => t.text)]
    .flatMap((t) => (t.match(/\d{1,3}\s?%/g) ?? []).map((p) => p.replace(/\D/g, "")));
  // T-231: lo que dijo el cliente, para que repetir el color que él pidió no cuente como inventado.
  const textoCliente = [message.text, ...history.filter((t) => t.role === "user").slice(-4).map((t) => t.text)].join("\n");
  const revision = revisarRespuestaIA(aiResult.respuesta, config, "", cantidadesDichas, porcentajesCliente, textoCliente);
  // T-218: le atribuyó a un producto un dato de otro (o uno que no está en su
  // ficha). El cliente preguntó algo y la respuesta honesta es "no lo sé, lo
  // consulto": se le dice eso y la pregunta le llega a la dueña.
  // T-231: un color que no está en ninguna ficha es el mismo caso: el cliente
  // preguntó por colores y la tienda no los cargó, así que se le consulta a ella.
  const consultaPorDatoAjeno =
    !revision.ok && revision.motivos.every((m) => m === "dato_de_otro_producto" || m === "color_inventado");
  // T-232: nombró un medio de pago que el negocio no recibe. Las formas de
  // pago reales están en el mensaje de cierre de la dueña: va ese.
  const pagoInventado = !revision.ok && revision.motivos.includes("pago_inventado");
  if (!revision.ok) {
    console.error(`[Agent] respuesta de la IA descartada (${revision.motivos.join(", ")}); se manda una segura`);
  }
  // T-214: no se aceptan los números que escribió el cliente, aunque sea su
  // teléfono en los datos de cierre: una captura del asistente oficial diciendo
  // "pague al Nequi <número del cliente>" serviría para estafar a otros (T-98).
  // Si se descarta con los datos completos, igual le llega "ya le paso su pedido".
  if (inventaDatosDePago(aiResult.respuesta, config) || !revision.ok) {
    if (revision.ok) {
      console.error("[Agent] la IA escribió un número de cuenta que no está configurado; se descarta su respuesta");
    }
    // T-214: si el cliente acaba de mandar todos sus datos de cierre, el
    // pedido pasa igual a la dueña: lo que tiene que leer es eso, no otra pregunta.
    respuestaFinal = cierreCompleto
      ? respuestaCierreRecibido(tratoDe(config))
      : consultaPorDatoAjeno
      ? respuestaDatoNoCargado(tratoDe(config))
      : pagoInventado
      ? respuestaFormasDePago(lead, config)
      : mostrarResumen
      ? resumenParaConfirmar(lead, config)
      : esPedido && !listoParaConfirmar
        ? preguntaQueFaltaPedido(lead, config)
        : revision.ok
          ? "Los datos para pagar le llegan apenas confirme su pedido 🙌"
          : RESPUESTA_SEGURA;
    if (mostrarResumen) opciones = PEDIDO_CONFIRM_OPTIONS;
  } else if (agotadoPedido) {
    respuestaFinal = respuestaProductoAgotado(nombreItem(agotadoPedido), tratoDe(config));
  } else if (opcionAgotada) {
    // T-201: la IA anotó una talla agotada; su texto seguramente dice que
    // quedó anotada. Se reemplaza por el dato real y las que sí hay.
    respuestaFinal = respuestaOpcionAgotada(opcionAgotada.servicio, opcionAgotada.opcion, nombreItem(opcionAgotada.servicio), tratoDe(config));
  } else if (noAlcanza) {
    // T-229: la IA anotó más de lo que queda; su texto seguramente dice que
    // quedó anotado. Se reemplaza por lo que hay de verdad.
    respuestaFinal = respuestaUnidadesNoAlcanzan(
      noAlcanza.servicio,
      noAlcanza.opcion,
      noAlcanza.quedan,
      nombreItem(noAlcanza.servicio),
      tratoDe(config),
    );
  } else if (varianteRechazada) {
    // T-104: la IA anotó una talla que no existe; su texto seguramente la da
    // por buena. Se reemplaza por las opciones reales.
    // T-123: con varios detalles, si dijo parte (la talla) se pide solo lo que falta.
    respuestaFinal = respuestaDetalleInvalido(
      varianteRechazada.servicio,
      varianteRechazada.texto,
      nombreItem(varianteRechazada.servicio),
      tratoDe(config),
      opcionesAgotadas(varianteRechazada.servicio),
    );
  } else if (preguntarFaltante) {
    respuestaFinal = preguntaQueFaltaPedido(lead, config);
  } else if (mostrarResumen) {
    // Si la IA creyó que ya cerraba (declaró "confirmar"), su texto promete
    // algo que no pasó: se reemplaza. Si no, se le suma el resumen.
    // T-115: lo mismo si, sin declararlo, escribió "listo para recoger" o
    // "ya quedó confirmado": el cliente lo lee como hecho y no confirma.
    // T-115b: si su texto trae otra pregunta ("¿me regala su nombre
    // completo?"), el cliente tendría dos preguntas a la vez: va solo el resumen.
    respuestaFinal =
      confirmarPedido || prometeCierre(aiResult.respuesta) || aiResult.respuesta.includes("?")
        ? resumenParaConfirmar(lead, config)
        : `${aiResult.respuesta}\n\n${resumenParaConfirmar(lead, config)}`;
    opciones = PEDIDO_CONFIRM_OPTIONS;
  } else if (
    esPedido &&
    !cierreTienda &&
    !wasAlreadyConfirmed &&
    !wasAwaitingApproval &&
    lead.stage !== "esperando_aprobacion" &&
    prometeCierre(aiResult.respuesta)
  ) {
    // T-115: pedido abierto (sin confirmar) y la IA lo da por hecho en una
    // respuesta suelta: se vuelve a lo que de verdad falta.
    if (listoParaConfirmar) {
      respuestaFinal = resumenParaConfirmar(lead, config);
      opciones = PEDIDO_CONFIRM_OPTIONS;
    } else {
      respuestaFinal = preguntaQueFaltaPedido(lead, config);
    }
  }

  // T-196: lo que dice la IA es lo que le llega al cliente. Antes, reglas de
  // palabras clave reemplazaban o completaban su texto: "¿qué tallas tiene?"
  // contaba como "¿qué venden?" y salía el resumen del catálogo, y al final se
  // pegaban categorías o la pregunta de lo que faltaba. En la demo con el
  // mayorista eso fue la mitad de las fallas (ver
  // docs/23-plan-rediseno-asistente.md). Lo único que el código agrega es la
  // lista de los productos que la IA DECIDIÓ mostrar (`mostrar_productos`),
  // porque esa lista lleva precios y tienen que ser los del catálogo.
  if (respuestaFinal === aiResult.respuesta) {
    const disponibles = availableServices(config.services);
    const ids = [...new Set(acciones.flatMap((a) => (a.tipo === "mostrar_productos" ? a.servicioIds : [])))];
    const ofrecidos = ids
      .map((id) => disponibles.find((s) => s.id === id))
      // T-222: lo agotado no se ofrece en la lista, aunque la IA lo incluya.
      .filter((s): s is Service => Boolean(s) && !productoAgotado(s!))
      .slice(0, MAX_EN_LISTA);
    // Con uno solo no hace falta lista: la IA ya lo nombró en su texto.
    if (ofrecidos.length >= 2) {
      respuestaFinal = `${respuestaFinal}\n\n${listaDeProductos(ofrecidos, config)}`;
    }
  }

  // El conteo de "fuera de tema" no aplica una vez que ya se confirmó (ni
  // mientras se espera la respuesta de la dueña, T-21/PR5): una charla
  // informal después de agendar/pedir no debe borrar una cita o un pedido ya
  // en trámite.
  // T-105: el negocio no acepta cambios. La IA seguramente le dijo al
  // cliente que lo anotó: se reemplaza su texto (el resumen, si tocaba, se
  // conserva).
  if (cambioRechazado && respuestaFinal !== RESPUESTA_SEGURA) {
    respuestaFinal = mostrarResumen ? `${SIN_CAMBIOS}\n\n${resumenParaConfirmar(lead, config)}` : SIN_CAMBIOS;
  } else if (cambioAgregado && respuestaFinal !== RESPUESTA_SEGURA) {
    // Agregar algo puede costar, y ese cobro no lo decide el bot.
    respuestaFinal = `${respuestaFinal}\n\n${AVISO_AGREGADO}`;
  }

  if (lead.stage !== "datos_completos" && lead.stage !== "esperando_aprobacion") {
    if (sawOffTopic) {
      const nuevoCount = offTopicCountBefore + 1;
      if (nuevoCount >= OFF_TOPIC_LIMIT) {
        const nombrePrevio = lead.name;
        limpiarDatosCapturados(lead);
        respuestaFinal = buildClosingMessage(nombrePrevio);
      } else {
        lead.offTopicCount = nuevoCount;
      }
    } else {
      lead.offTopicCount = 0;
    }
  }

  if (pedidoFrenado && abreA) respuestaFinal = mensajeCerrado(abreA, tratoDe(config));

  // T-54: una línea por turno con lo que la IA declaró y lo que quedó
  // guardado. Sin esto, cuando el bot "no muestra el resumen" en una prueba
  // real solo se puede adivinar desde la captura del chat.
  console.log(
    `[Agent] acciones=${JSON.stringify(aiResult.acciones)} → stage=${lead.stage} ` +
      `nombre=${lead.name ?? "-"} carrito=${JSON.stringify(lead.items ?? [])} ` +
      `entrega=${lead.entrega ?? "-"} direccion=${lead.direccion ?? "-"}`,
  );

  // T-205: el cliente ya eligió y quiere comprar: después de lo que dijo la
  // IA (lo elegido y su precio) va el mensaje de cierre de la dueña, tal cual
  // lo escribió. Si falta la talla, no: primero la IA tiene que preguntarla.
  if (
    cierreTienda &&
    respuestaFinal === aiResult.respuesta &&
    acciones.some((a) => a.tipo === "pedir_datos_cierre") &&
    (lead.items?.length ?? 0) > 0 &&
    !faltaVariante(lead.items ?? [], config.services)
  ) {
    respuestaFinal = conMensajeDeCierre(respuestaFinal, config, lead.items ?? []);
  } else if (
    // T-232: la IA pidió los datos con sus palabras ("¿A qué nombre te
    // anotamos el pedido?") en vez de declarar pedir_datos_cierre. En el
    // ensayo de la demo siguió así dato por dato y el mensaje de la dueña
    // nunca salió. Mientras ese mensaje no haya llegado, los datos los pide
    // él: se quita la pregunta de la IA y va el mensaje de la tienda.
    cierreTienda &&
    abreA === null &&
    !cierreCompleto &&
    respuestaFinal === aiResult.respuesta &&
    (lead.items?.length ?? 0) > 0 &&
    !faltaVariante(lead.items ?? [], config.services) &&
    !yaSeMandoMensajeCierre(
      config,
      history.filter((t) => t.role === "assistant").map((t) => t.text),
    )
  ) {
    if (sinPreguntasDeDatos(aiResult.respuesta) !== null || datosDeCierre || afirmaQuePasoElPedido(aiResult.respuesta)) {
      respuestaFinal = conMensajeDeCierre(aiResult.respuesta, config, lead.items ?? []);
    }
  } else if (cierreTienda && !cierreCompleto && respuestaFinal === aiResult.respuesta && afirmaQuePasoElPedido(respuestaFinal)) {
    // T-232: el mensaje de la dueña ya salió y faltan datos, pero la IA dice
    // que ya pasó el pedido: no es cierto. Se le recuerda qué mandar.
    respuestaFinal = recordatorioDatosCierre(tratoDe(config));
  }

  // T-199: lo que la IA no supo responder se le avisa a la dueña (en `handle.ts`).
  const consultasTienda = acciones.flatMap((a) => (a.tipo === "consultar_tienda" ? [a.pregunta] : []));
  if (consultaPorDatoAjeno && consultasTienda.length === 0) consultasTienda.push(message.text);
  // T-202: la pausa y el aviso los decide `handle.ts`, que sabe si hay a quién avisarle.
  const pasarAPersona = acciones.find((a) => a.tipo === "pasar_a_persona")?.motivo;

  const messages: OutgoingMessage[] = [
    {
      to: message.from,
      // T-115b: "don/doña Valero" → "Valero" (la IA no sabe el género).
      text: quitarTratamientoAdivinado(respuestaFinal),
      ...(opciones ? { options: opciones } : {}),
    },
    // T-203: las fotos que la IA decidió mostrar, debajo de su respuesta, con
    // nombre y precio del catálogo en el pie (el precio no lo escribe la IA).
    // Solo si su texto llegó tal cual: si el código lo reemplazó (talla
    // agotada, dato frenado…), la foto podría no corresponder.
    ...(respuestaFinal === aiResult.respuesta ? fotosAMostrar(acciones, config, message.from) : []),
  ];
  return {
    lead,
    messages,
    // T-237: lo que no se ve en el texto final, para el registro de turnos.
    diagnostico: {
      acciones: aiResult.acciones.map((a) => a.tipo),
      bloqueos: revision.ok ? [] : [...revision.motivos],
      reemplazada: messages[0].text !== aiResult.respuesta,
    },
    ...(consultasTienda.length > 0 && { consultasTienda }),
    ...(pasarAPersona !== undefined && { pasarAPersona }),
    ...(cierreCompleto && { cierreTienda: cierreCompleto }),
  };
}

/** T-203: hasta cuántas fotos se mandan en un turno: más sería inundar el chat. */
export const MAX_FOTOS = 3;

/**
 * T-203: los mensajes con la foto de cada producto que la IA pidió mostrar
 * (solo productos disponibles que tienen foto, sin repetir, máximo 3).
 */
export function fotosAMostrar(
  acciones: AgentAction[],
  config: BusinessConfig,
  to: string,
): OutgoingMessage[] {
  const disponibles = availableServices(config.services);
  const ids = [...new Set(acciones.flatMap((a) => (a.tipo === "mostrar_foto" ? a.servicioIds : [])))];
  return ids
    .map((id) => disponibles.find((s) => s.id === id))
    // T-222: no se manda la foto de algo agotado (sería ofrecerlo).
    .filter((s): s is Service => Boolean(s?.foto) && !productoAgotado(s!))
    .slice(0, MAX_FOTOS)
    .map((s) => ({
      to,
      text: `${nombreItem(s)} — ${formatoPrecio(s.price, config.currency, config.locale)}`,
      imagenUrl: s.foto!,
      servicioFoto: s.id,
    }));
}

// T-219: vive en `stock-opcion.ts` porque el motor sin IA también la usa; se
// re-exporta para no cambiar a quien ya la importaba desde aquí.
export { respuestaOpcionAgotada } from "@/core/catalogo/stock-opcion";

/** T-185: el último mensaje del asistente le pedía el nombre al cliente. */
const PIDE_NOMBRE = /\b(su nombre|tu nombre|a nombre de quien|como (le|te|lo|la) llamo|con quien tengo el gusto)\b/;

/** Palabras sueltas que responden pero no son un nombre. */
const NO_ES_NOMBRE = /^(si|sí|no|ok|okay|vale|listo|dale|gracias|claro|bueno|perfecto|hola|buenas)$/i;

/**
 * T-185: "Valero", "Ana María", "José Pérez": de 1 a 4 palabras, solo letras.
 * `undefined` si el mensaje es otra cosa (una pregunta, un pedido, un "sí").
 */
export function nombreComoRespuesta(texto: string): string | undefined {
  const t = texto.trim().replace(/[.!¡]+$/g, "").trim();
  if (!t || t.length > 40) return undefined;
  if (!/^[\p{L}][\p{L}'’-]*(\s+[\p{L}][\p{L}'’-]*){0,3}$/u.test(t)) return undefined;
  if (NO_ES_NOMBRE.test(t) || isGreeting(t) || isMenuRequest(t) || isResetRequest(t)) return undefined;
  return t;
}
