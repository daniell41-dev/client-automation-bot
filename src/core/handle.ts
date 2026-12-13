/**
 * Orquestación de un mensaje entrante.
 *
 * Ata las tres piezas del core: storage (buscar/guardar el lead) + motor
 * (decidir la respuesta). Es reutilizable por el webhook de WhatsApp y por el
 * simulador offline, así ambos ejecutan exactamente la misma lógica.
 *
 * Dos modos de IA (`config.ai.modo`, default "agente"):
 *   - "agente": la IA decide qué acciones corresponden al turno (elegir
 *     servicio, guardar datos, confirmar, detectar fuera de contexto) — ver
 *     `agent.ts`. Requiere `llm` + `sessionRepo` + una persona configurada
 *     para el canal; si algo falta, o si la IA falla, cae al motor
 *     determinista de siempre para ese mensaje (nunca se rompe la charla).
 *   - "guiado": el funnel de siempre, paso a paso, con la IA solo
 *     reformulando el tono de las plantillas (`enhance`).
 */

import type {
  BusinessConfig,
  CartItem,
  IncomingMessage,
  Lead,
  OutgoingMessage,
  Service,
  SessionMemory,
} from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import type { SessionRepository } from "@/core/storage/session-repository";
import type { DiagnosticoTurno } from "@/core/storage/turno-repository";
import { comprasAnteriores, MAX_COMPRAS } from "@/core/engine/compras-anteriores";
import type { InventoryRepository } from "@/core/storage/inventory-repository";
import type { ComprobanteRepository } from "@/core/storage/comprobante-repository";
import type { EstadoPedido, ItemPedido, Pedido, PedidoRepository } from "@/core/storage/pedido-repository";
import type { PaymentGateway } from "@/core/payments/gateway";
import type { ILLMProvider } from "@/core/ai/provider";
import type { PaymentReceiptDescription } from "@/core/ai/payment-receipt-schema";
import type { CalendarApi } from "@/core/storage/adapters/google/calendar";
import { createLead, interpretableOptions, respond } from "@/core/engine/responder";
import { calcularSeñalesPago, type Señal } from "@/core/engine/señales-pago";
import { enAtencionHumana, mensajeAlCliente, olvidarPausaVencida, pideHablarConPersona, textoAvisoDuena } from "@/core/engine/atencion-humana";
import {
  cuentasDeConfig,
  destinosDePago,
  normalizarReferencia,
  gruposDeCuentas,
  textoCuentasPago,
  textoCuentasPorMoneda,
} from "@/core/engine/datos-pago";
import { cuentaDelPago, describirCuenta } from "@/core/engine/cuenta-del-pago";
import { decidirAccionWompi, type EstadoWompi } from "@/core/engine/pago-wompi";
import { runAgentTurn } from "@/core/ai/agent";
import { productoCitado } from "@/core/engine/fotos-enviadas";
import { textoConsultaDuena } from "@/core/engine/consulta-tienda";
import { avisoDuena, parametrosAviso, type AvisoDuena } from "@/core/engine/aviso-duena";
import { motivoCierreDuena, textoCierreDuena } from "@/core/engine/cierre-tienda";
import { pideNoContactar } from "@/core/engine/seguimientos";
import { reformulacionSegura } from "@/core/ai/filtro-respuesta";
import { availableServices, isResetRequest } from "@/core/engine/intake";
import { buildCalendarEvent } from "@/core/engine/calendar-event";
import { validarCita } from "@/core/engine/horarios";
import { citaCumplida, cerrarCitaCumplida } from "@/core/engine/appointment-lifecycle";
import { pedidoFinalizado, cerrarPedidoFinalizado } from "@/core/engine/pedido-lifecycle";
import { inactivo, limpiarDatosCapturados, reseteablePorInactividad } from "@/core/engine/session-lifecycle";
import { mensajeCatalogo, TEXTO_CATALOGO } from "@/core/engine/catalogo-pdf";
import { buscarProductos } from "@/core/catalogo/buscar";
import { describirOrigen, registrarOrigen } from "@/core/engine/origen";
import { nombreItem, resumenCarrito, totalPedido } from "@/core/engine/flows/pedido";
import { conStockReal, esClaveDeOpcion, lineasDeStock, nombresDeFaltantes } from "@/core/catalogo/stock-opcion";
import { segunTrato, tratoDe } from "@/core/ai/trato";
import { registrarFallaInventario } from "@/core/storage/salud-inventario";
import { BOTON_APROBAR, BOTON_RECHAZAR, BOTON_RESTO, interpretarDecisionDueña } from "@/core/engine/approval";
import { transition } from "@/core/engine/lead-state";
import { pagoVencido, pedidoPendienteDeDecision, transicionarPedido } from "@/core/engine/pedido-estado";
import { generarCodigoRetiro, mensajeCodigoRetiro } from "@/core/engine/codigo-retiro";
import {
  avisoCuentaParaDueña,
  mensajeCuentaRecibida,
  mensajePedirCuenta,
  pareceCuenta,
} from "@/core/engine/devolucion";
import { DEFAULT_PEDIDO_CONFIRMADO, DEFAULT_PEDIDO_RECHAZADO } from "@/core/engine/responder";
import { DEFAULT_TIMEZONE } from "@/core/timezone";
import { render } from "@/core/engine/templating";
import { formatoPrecioEntre, monedasExtraDe, redondearCentavos } from "@/core/moneda";
import { productosDeImagen, type ResultadoImagen } from "@/core/catalogo/por-imagen";
import { listaDeProductos } from "@/core/catalogo/lista";
import { detallesDe } from "@/core/engine/detalles";
import { precioUnitario, preguntaPorMayor, respuestaPreciosMayor, unidadesPedido, vendeAlMayor } from "@/core/engine/precios-mayor";
import { configDePago, monedaDelComprobante, resumenDelPedido, totalesPorMoneda } from "@/core/engine/moneda-pago";
import { esperandoDatosPostPago, iniciarDatosPostPago, registrarDatoPostPago } from "@/core/engine/datos-post-pago";

/**
 * Lo mínimo que necesita `handleIncoming` para avisarle a la dueña por
 * WhatsApp. `WhatsAppChannel` ya cumple esta forma (mismo `send`), así que el
 * webhook puede pasar el mismo canal que usa para responderle al cliente.
 */
export interface OwnerNotifier {
  /**
   * T-212: solo acepta un \`AvisoDuena\` (ver \`engine/aviso-duena.ts\`), que
   * siempre trae los datos de la plantilla de Meta. Así ningún aviso nuevo se
   * pierde cuando la dueña no escribió en las últimas 24 horas.
   */
  // T-203: el canal devuelve el id del mensaje; al aviso no le importa.
  send(message: AvisoDuena): Promise<unknown>;
}

/**
 * Resultado de procesar un mensaje. `modo` dice quién redactó la respuesta
 * de verdad: "agente" (la IA decidió las acciones del turno) o "guiado" (el
 * funnel determinista, con o sin `enhance()` encima). `motivoFallback` solo
 * viene con contenido cuando el negocio SÍ tiene el modo agente configurado
 * pero este turno puntual no pudo usarlo — sin esto, un fallback silencioso
 * es indistinguible de un "guiado" configurado a propósito (ver
 * docs/13-modo-agente.md).
 */
export interface HandleResult {
  messages: OutgoingMessage[];
  modo: "agente" | "guiado";
  motivoFallback?: string;
  /**
   * T-199b: lo que el asistente le consultó a la tienda en este turno, para
   * que el canal lo guarde (Preguntas en el portal). `handle.ts` no escribe en
   * esa tabla: lo hace quien llama, igual que con los envíos.
   */
  consultasTienda?: { pregunta: string; contacto: string; cliente?: string }[];
  /** T-237: lo que hizo la IA en el turno, para el registro (`turnos_ia`). Solo en modo agente. */
  diagnostico?: DiagnosticoTurno;
}

/**
 * T-23.5: descarga la imagen de un `media_id` ya resuelto por el canal (ver
 * `channels/whatsapp/media.ts` para la implementación real de WhatsApp).
 * `handle.ts` no importa esa implementación directamente — se mantiene
 * agnóstico de canal, igual que `OwnerNotifier`/`CalendarApi` — y nunca
 * lanza: sin esto, un mensaje con foto cae al mensaje de respaldo.
 */
export type MediaDownloader = (
  mediaId: string,
  /** T-46: "audio" para notas de voz; sin esto, se espera una imagen. */
  tipo?: "imagen" | "audio",
) => Promise<{ base64: string; mimeType: string } | null>;

/** §1.5 del plan: nunca un error silencioso ni un mensaje vacío ante una imagen que no se pudo procesar. */
const FALLBACK_VISION = "No pude ver bien la imagen, ¿me dice el nombre o la referencia?";

/** T-46: mismo criterio que `FALLBACK_VISION`, para una nota de voz que no se pudo escuchar. */
export const FALLBACK_AUDIO = "No pude escuchar bien su audio 🙈 ¿Me lo escribe, por favor?";

/** §1.4 del plan: recetas/fórmulas médicas NUNCA se procesan en farmacias — regla dura, sin excepción. */
function esRubroFarmaceutico(rubro?: string): boolean {
  return /farmac/i.test(rubro ?? "");
}

const RECHAZO_RECIPE_MEDICO =
  "Por políticas de salud, las recetas o fórmulas médicas no se procesan por aquí — ese trámite se hace en persona con la farmacia 🙏";

/** Precio formateado en la moneda del negocio (T-153: todos pasan por `formatoPrecio`). */
function formatPrice(config: BusinessConfig, price: number): string {
  // T-175: en la config de otra moneda (configDePago), "$ 1 COP" si el negocio no es en pesos.
  return formatoPrecioEntre(price, config.currency, config.monedaDelNegocio ?? config.currency, config.locale);
}

/**
 * T-156: la respuesta a una foto. Con la referencia leída se afirma el
 * producto (y se pregunta lo que falta para pedirlo); con parecidos se
 * ofrecen como lista y se pide confirmar, nunca se da uno por hecho. Los
 * catálogos sin referencias responden como antes (`responderBusquedaImagen`).
 */
function responderImagen(resultado: ResultadoImagen, config: BusinessConfig): string {
  if (resultado.tipo === "referencia") {
    const { productos } = resultado;
    if (productos.length === 1) {
      const [s] = productos;
      const detalles = detallesDe(s).map((d) => d.nombre.toLowerCase());
      const pregunta = detalles.length ? `¿Cuántas unidades quiere y en qué ${detalles.join(" y ")}?` : "¿Cuántas unidades quiere?";
      return `Sí, lo tenemos 🙌\n\n${listaDeProductos([s], config).replace(/^1\. /, "")}\n\n${pregunta}`;
    }
    return `En la imagen veo estos:\n\n${listaDeProductos(productos, config)}\n\n¿Cuál le interesa?`;
  }
  if (resultado.tipo === "parecidos") {
    const { productos, referenciaLeida } = resultado;
    const uno = productos.length === 1;
    // T-161: si la foto trae una referencia que no es de este catálogo, se
    // dice tal cual. "No alcanzo a ver la referencia" con la referencia bien
    // visible hacía pensar que el asistente no leía.
    if (referenciaLeida) {
      return (
        `Veo la referencia ${referenciaLeida} en la imagen, pero no la encuentro en nuestro catálogo. ` +
        `Lo más parecido que tenemos:\n\n${listaDeProductos(productos, config)}\n\n¿Le sirve ${uno ? "este" : "alguno de estos"}?`
      );
    }
    return (
      `No alcanzo a ver la referencia en la imagen, pero se parece a ${uno ? "este" : "estos"}:\n\n` +
      `${listaDeProductos(productos, config)}\n\n¿Es ${uno ? "este" : "alguno de estos"}? Si me dice la referencia, lo ubico de una.`
    );
  }
  if (resultado.tipo === "ninguno" && resultado.referenciaLeida) {
    return `Veo la referencia ${resultado.referenciaLeida} en la imagen, pero no la encuentro en nuestro catálogo. ¿Me confirma la referencia o me cuenta qué modelo busca?`;
  }
  return responderBusquedaImagen(resultado.tipo === "legado" ? resultado.productos : [], config);
}

/**
 * T-23.5/§1.2: arma la respuesta según cuántos candidatos encontró
 * `buscarProducto` — 1 = afirma (match exacto por referencia), 2 o más =
 * propone y pregunta, 0 = pide el nombre o la referencia por texto. Nunca
 * inventa un producto que no está en `candidatos`.
 */
function responderBusquedaImagen(candidatos: Service[], config: BusinessConfig): string {
  if (candidatos.length === 0) {
    return "No encontré ese producto en el catálogo — ¿me dice el nombre o la referencia?";
  }
  if (candidatos.length === 1) {
    const [s] = candidatos;
    return `Sí, tenemos ${s.name} a ${formatPrice(config, s.price)}. ¿Cuántos quiere?`;
  }
  const opciones = candidatos.map((s) => `- ${s.name} (${formatPrice(config, s.price)})`).join("\n");
  return `Encontré estas opciones parecidas:\n${opciones}\n¿Cuál es la que busca?`;
}

/**
 * T-23.5: deja constancia en el historial de sesión SOLO EN TEXTO (nunca la
 * imagen — ver §1.3 del plan: se procesa en memoria y se descarta) y arma el
 * resultado. `resumenImagen` es lo que queda grabado del lado del cliente,
 * p. ej. `"[imagen] Toyota filtro de aceite"`.
 */
async function imageReply(
  message: IncomingMessage,
  texto: string,
  resumenImagen: string,
  sessionRepo: SessionRepository | undefined,
  now: Date,
): Promise<HandleResult> {
  if (sessionRepo) {
    const session = await getOrCreateSession(sessionRepo, message, false);
    session.history.push({ role: "user", text: resumenImagen, timestamp: message.timestamp });
    session.history.push({ role: "assistant", text: texto, timestamp: now.toISOString() });
    await sessionRepo.save(session);
  }
  return { messages: [{ to: message.from, text: texto }], modo: "guiado" };
}

/**
 * T-23.5: orquesta el turno completo de un mensaje CON imagen. Orden fijo:
 * descargar media -> `describeImage` -> bloqueo duro de récipe en
 * farmacéutico -> `buscarProducto` -> responder según cantidad de
 * candidatos. Cualquier fallo en el camino (descarga, descripción) cae al
 * `FALLBACK_VISION` — nunca rompe la conversación ni deja al cliente sin
 * respuesta.
 */
async function handleImageMessage(
  message: IncomingMessage,
  config: BusinessConfig,
  llm: ILLMProvider,
  sessionRepo: SessionRepository | undefined,
  mediaDownloader: MediaDownloader,
  now: Date,
): Promise<HandleResult> {
  const media = await mediaDownloader(message.image!.mediaId);
  if (!media) {
    return imageReply(message, FALLBACK_VISION, "[imagen] (no se pudo descargar)", sessionRepo, now);
  }

  const descripcion = await llm.describeImage?.({
    base64: media.base64,
    mimeType: media.mimeType,
    caption: message.text || undefined,
  });
  if (!descripcion) {
    return imageReply(message, FALLBACK_VISION, "[imagen] (no se pudo describir)", sessionRepo, now);
  }

  const resumenImagen = `[imagen] ${[descripcion.marca, descripcion.tipoProducto].filter(Boolean).join(" ")}`;

  if (descripcion.esRecipeMedico && esRubroFarmaceutico(config.rubro)) {
    return imageReply(message, RECHAZO_RECIPE_MEDICO, resumenImagen, sessionRepo, now);
  }

  // T-156: referencia leída en la captura → exacto; si no, parecidos (que
  // el cliente confirma) o lo de antes. En el historial queda qué productos
  // eran, para que el siguiente "6 de la talla 10" sepa de cuál habla.
  const resultado = productosDeImagen(descripcion, config.services);
  // T-160: una línea por foto, para saber qué vio y qué encontró si algo
  // sale raro (sin datos del cliente: solo el negocio y el resultado).
  console.log(
    `[Visión] ${config.slug}: ${resultado.tipo}` +
      ("productos" in resultado ? ` (${resultado.productos.length})` : "") +
      ` · texto=${JSON.stringify(descripcion.textoVisible.slice(0, 5))}`,
  );
  const texto = responderImagen(resultado, config);
  const vistos =
    resultado.tipo === "referencia" || resultado.tipo === "parecidos"
      ? resultado.productos.map((s) => s.referencia ?? s.name).join(", ")
      : "";
  return imageReply(message, texto, vistos ? `${resumenImagen} → ${vistos}` : resumenImagen, sessionRepo, now);
}

/** Default si el negocio no configuró `messages.pedirComprobante` (T-24.4). */
const DEFAULT_PEDIR_COMPROBANTE =
  "Para confirmar su pedido, haga el pago y envíenos la foto del comprobante 📸";
/** T-33: con datos de pago cargados, el cliente sabe A DÓNDE pagar sin tener que preguntar. */
const DEFAULT_PEDIR_COMPROBANTE_CON_DATOS =
  "Para confirmar su pedido, pague a:\n{{datosPago}}\n\nY envíenos la foto del comprobante 📸";
/** T-166: con las cuentas de varias monedas, el cliente elige con cuál paga. */
const DEFAULT_PEDIR_COMPROBANTE_VARIAS_MONEDAS =
  "Para confirmar su pedido, pague como le quede mejor:\n\n{{datosPago}}\n\nY envíenos la foto del comprobante 📸";

/**
 * §1.6, no negociable: el cliente NUNCA se entera de "pago confirmado" acá —
 * solo que se lo pasamos a la dueña. La confirmación real llega recién
 * cuando ella responde (reusa `handleOwnerApproval`, sin cambios).
 */
/**
 * T-30: crea el pedido del carrito confirmado. Best-effort, igual que los
 * comprobantes: si la tabla todavía no existe (migración 0015 sin aplicar)
 * o la base falla, la conversación con el cliente sigue como antes de T-30
 * — el pedido es la libreta de la dueña, no la venta en sí.
 */
/** Las líneas del pedido con el precio cobrado en la moneda de `config`. */
function itemsDelPedido(carrito: CartItem[], config: BusinessConfig): ItemPedido[] {
  // T-142: el precio guardado es el que se cobró (al mayor si el pedido llegó al escalón).
  const unidades = unidadesPedido(carrito);
  return carrito.flatMap((item) => {
    const service = config.services.find((s) => s.id === item.serviceId);
    return service
      ? [
          {
            serviceId: item.serviceId,
            nombre: nombreItem(service, item.variante),
            cantidad: item.cantidad,
            precioUnitario: precioUnitario(service, config, unidades),
            ...(item.variante !== undefined && { variante: item.variante }),
            ...(item.nota !== undefined && { nota: item.nota }),
          },
        ]
      : [];
  });
}

async function crearPedidoDelCarrito(
  pedidos: PedidoRepository | undefined,
  lead: Lead,
  config: BusinessConfig,
  negocio: string,
  estado: EstadoPedido,
  /** T-32: si se le descontó stock al crearlo (con Wompi, todavía no). */
  stockReservado: boolean,
): Promise<Pedido | undefined> {
  if (!pedidos || !lead.items?.length) return undefined;
  // T-164/T-166: el pedido nace en la moneda que dijo el cliente o, si no
  // dijo, en la principal (al llegar el comprobante pasa a la que pagó).
  config = configDePago(config, lead.monedaPago);
  try {
    return await pedidos.crear({
      negocio,
      leadId: lead.id,
      contacto: lead.contact,
      cliente: lead.name,
      items: itemsDelPedido(lead.items, config),
      total: totalPedido(lead.items, config.services, config, lead.entrega),
      moneda: config.currency,
      modalidad: lead.entrega,
      direccion: lead.direccion,
      estado,
      stockReservado,
    });
  } catch (err) {
    console.error("[Pedidos] no se pudo crear el pedido (la conversación sigue igual):", err);
    return undefined;
  }
}

/**
 * T-30: mueve el pedido abierto del lead al estado `hacia`. Best-effort por
 * el mismo motivo que `crearPedidoDelCarrito`; una transición inválida (p.
 * ej. aprobar un pedido ya rechazado) se registra y NO se aplica.
 */
async function moverPedidoDelLead(
  pedidos: PedidoRepository | undefined,
  leadId: string,
  hacia: EstadoPedido,
): Promise<Pedido | undefined> {
  if (!pedidos) return undefined;
  try {
    const pedido = await pedidos.abiertoDeLead(leadId);
    if (!pedido) return undefined;
    const estado = transicionarPedido(pedido.estado, hacia);
    if (estado !== pedido.estado) await pedidos.actualizarEstado(pedido.id, estado);
    return { ...pedido, estado };
  } catch (err) {
    console.error(`[Pedidos] no se pudo pasar el pedido a "${hacia}":`, err);
    return undefined;
  }
}

/** "pedido #12 de Laura" — o "pedido de Laura" si no hay número (sin tabla de pedidos). */
function etiquetaPedido(lead: Lead, pedido: Pedido | undefined): string {
  return `${pedido ? `pedido #${pedido.numero}` : "pedido"} de ${lead.name ?? lead.contact}`;
}

/**
 * T-32: devuelve al inventario las unidades de un carrito que no se vendió.
 * Best-effort: si falla, el producto queda con menos stock del real (lo
 * mismo que pasaba antes de T-32), nunca con más.
 */
async function devolverStock(
  inventory: InventoryRepository | undefined,
  negocio: string,
  items: CartItem[] | undefined,
  services: Service[],
): Promise<void> {
  if (!inventory || !items?.length) return;
  try {
    // T-104: sumadas por producto (dos tallas del mismo jean son un solo
    // stock). T-179: y a cada talla con unidades propias, su parte.
    await inventory.incrementCart(negocio, lineasDeStock(items, services));
  } catch (err) {
    registrarFallaInventario("devolver las unidades de un pedido no concretado", err);
  }
}

/**
 * T-32: cierra un pedido que venció sin pago y devuelve su stock. El lead lo
 * resetea quien llama (cada camino tiene su propia forma de seguir).
 */
async function vencerPedido(
  pedidos: PedidoRepository,
  inventory: InventoryRepository | undefined,
  pedido: Pedido,
  negocio: string,
  services: Service[],
): Promise<void> {
  try {
    await pedidos.actualizarEstado(pedido.id, transicionarPedido(pedido.estado, "vencido"));
  } catch (err) {
    console.error(`[Pedidos] no se pudo vencer el pedido #${pedido.numero}:`, err);
    return;
  }
  if (pedido.stockReservado) await devolverStock(inventory, negocio, pedido.items, services);
}

/** Deja al lead como recién llegado, sin el carrito del pedido que no se concretó. */
function soltarPedidoDelLead(lead: Lead): Lead {
  const limpio = { ...lead, items: undefined };
  limpiarDatosCapturados(limpio);
  return limpio;
}

function respuestaComprobanteRecibido(config: BusinessConfig): string {
  return `Recibí su comprobante, se lo paso a ${config.name} para confirmar y le aviso 🙏`;
}

const FALLBACK_COMPROBANTE_ILEGIBLE =
  "No pude leer bien el comprobante — ¿me lo reenvía más claro, por favor?";

/**
 * T-24.4: orquesta el turno de un comprobante de pago. Orden fijo:
 * descargar media -> `describePaymentReceipt` -> calcular señales contra
 * los comprobantes previos del negocio -> guardar (best-effort: una
 * referencia repetida ya quedó capturada en las señales ANTES del intento
 * de guardado, así que un fallo acá no le oculta nada a la dueña) -> avisar
 * a la dueña con el resumen + señales, nunca confirmar nada al cliente.
 */
async function handlePaymentReceiptMessage(
  message: IncomingMessage,
  config: BusinessConfig,
  lead: Lead,
  llm: ILLMProvider,
  sessionRepo: SessionRepository | undefined,
  mediaDownloader: MediaDownloader,
  notifier: OwnerNotifier | undefined,
  comprobantes: ComprobanteRepository | undefined,
  negocioParaStock: string | undefined,
  now: Date,
  pedidos: PedidoRepository | undefined,
): Promise<HandleResult> {
  const media = await mediaDownloader(message.image!.mediaId);
  if (!media) {
    return imageReply(
      message,
      FALLBACK_COMPROBANTE_ILEGIBLE,
      "[comprobante] (no se pudo descargar)",
      sessionRepo,
      now,
    );
  }

  const descripcion = await llm.describePaymentReceipt?.({
    base64: media.base64,
    mimeType: media.mimeType,
    caption: message.text || undefined,
  });
  if (!descripcion || descripcion.legible === "ilegible") {
    return imageReply(message, FALLBACK_COMPROBANTE_ILEGIBLE, "[comprobante] (ilegible)", sessionRepo, now);
  }

  const negocio = negocioParaStock ?? config.slug;
  // T-66: el pedido abierto ANTES de moverlo, para saber cuánto pagó ya con
  // comprobantes anteriores (pagó una parte y la dueña le pidió el resto).
  // Su total es la copia congelada al confirmar: manda sobre el carrito.
  const abierto = pedidos ? await pedidos.abiertoDeLead(lead.id).catch(() => null) : null;
  const enMoneda = configDePago(config, lead.monedaPago);
  let total = abierto?.total ?? totalPedido(lead.items ?? [], enMoneda.services, enMoneda, lead.entrega);
  const pagadoAntes = abierto?.montoPagado ?? 0;
  // T-165: la moneda del comprobante solo se compara en negocios que cobran
  // en varias; en los de una sola, un "$" mal leído sería una alarma falsa.
  const variasMonedas = monedasExtraDe(config.currency, config.monedasExtra).length > 0;
  let monedaPedido = abierto?.moneda ?? enMoneda.currency;
  // T-166: el cliente vio el total en cada moneda y todas las cuentas: la
  // moneda la decide su comprobante, aunque antes hubiera dicho otra. Con un
  // pago ya registrado no se cambia: el resto va en la moneda del primero.
  let pasaAMoneda: string | undefined;
  if (variasMonedas && pagadoAntes === 0) {
    const totales = totalesPorMoneda(lead.items ?? [], config, lead.entrega);
    const pagada = totales.find((t) => t.moneda === monedaDelComprobante(descripcion, totales));
    if (pagada && pagada.moneda !== monedaPedido) {
      pasaAMoneda = pagada.moneda;
      monedaPedido = pagada.moneda;
      total = pagada.total;
    }
  }

  let señales: Señal[] = [];
  let comprobanteCreado: { id: string } | undefined;
  if (comprobantes) {
    try {
      const previos = await comprobantes.listar(negocio);
      señales = calcularSeñalesPago(
        descripcion,
        { total, pagadoAntes, moneda: variasMonedas ? monedaPedido : undefined },
        {
          destinos: destinosDePago(config.pagos),
          cuentas: cuentasDeConfig(config.pagos),
          comprobantesPrevios: previos.map((p) => ({
            referencia: p.referencia,
            contacto: p.leadId ?? "",
            creadoEn: p.creadoEn,
          })),
        },
        lead.id,
        now,
      );
      comprobanteCreado = await comprobantes.crear({
        negocio,
        leadId: lead.id,
        referencia: normalizarReferencia(descripcion.referencia),
        monto: descripcion.monto,
        moneda: descripcion.moneda,
        banco: descripcion.banco,
        fechaComprobante: descripcion.fechaISO,
        señales,
      });
    } catch (err) {
      console.error("[Pagos] no se pudo guardar el comprobante (las señales ya se calcularon igual):", err);
    }
    // T-38b: la foto, para que la dueña la vea en el panel al lado del
    // pedido. Aparte del guardado de arriba: si falla, el comprobante y sus
    // señales quedan igual (la dueña pierde la foto, no el aviso).
    if (comprobanteCreado) {
      try {
        await comprobantes.adjuntarImagen(comprobanteCreado.id, negocio, media);
      } catch (err) {
        console.error("[Pagos] no se pudo guardar la foto del comprobante:", err);
      }
    }
  }

  // T-30: con comprobante en mano, el pedido pasa a esperar la decisión de
  // la dueña. Un segundo comprobante del mismo pedido lo deja igual.
  const pedido = await moverPedidoDelLead(pedidos, lead.id, "por_verificar");
  // T-166: pagó en otra de las monedas: el pedido pasa a esa, con los precios
  // de la dueña en ella, para que en el portal vea lo que de verdad le pagaron.
  if (pedido && pedidos && pasaAMoneda && lead.items?.length) {
    const cambio = { moneda: pasaAMoneda, total, items: itemsDelPedido(lead.items, configDePago(config, pasaAMoneda)) };
    try {
      await pedidos.cambiarMoneda(pedido.id, cambio);
      Object.assign(pedido, cambio);
    } catch (err) {
      console.error("[Pedidos] no se pudo pasar el pedido a la moneda del comprobante:", err);
    }
  }
  // T-31: el comprobante queda atado a ESTE pedido, así la decisión de la
  // dueña se registra también en el comprobante (aprobado / rechazado).
  if (pedido && comprobanteCreado && pedidos) {
    try {
      await pedidos.vincularComprobante(pedido.id, comprobanteCreado.id);
    } catch (err) {
      console.error("[Pedidos] no se pudo vincular el comprobante al pedido:", err);
    }
  }

  // T-66: se suma lo que dice este comprobante. Uno con referencia repetida
  // no suma: es la misma transferencia mandada otra vez (o un pantallazo
  // reciclado), y contarla dos veces haría creer que ya no falta nada.
  // T-165: un pago en otra moneda tampoco suma: 3.850 bolívares contados
  // como dólares harían creer que pagó de más. Lo decide la dueña.
  let faltante: number | undefined;
  const noSuma = señales.some((s) => s.tipo === "referencia_repetida" || s.tipo === "moneda_distinta");
  if (pedido && pedidos && descripcion.monto !== undefined && !noSuma) {
    const pagado = redondearCentavos(pagadoAntes + descripcion.monto);
    try {
      await pedidos.registrarPago(pedido.id, pagado);
      pedido.montoPagado = pagado;
    } catch (err) {
      console.error("[Pedidos] no se pudo registrar lo pagado (falta la migración 0024?):", err);
    }
    // Solo si quedó guardado: si no, el segundo comprobante no tendría
    // contra qué sumarse y "pedir el resto" terminaría en "monto distinto".
    if (pedido.montoPagado === pagado && pagado < total) faltante = redondearCentavos(total - pagado);
  }

  if (notifier && config.notifyPhoneNumber) {
    // T-166: el aviso va en la moneda del pedido (la que pagó, según el
    // comprobante). Solo para el aviso: el lead no se guarda desde acá.
    const leadDelAviso = variasMonedas ? { ...lead, monedaPago: monedaPedido } : lead;
    await avisarPedidoNuevo(leadDelAviso, config, notifier, pedidos, negocio, {
      pidiendoAprobacion: true,
      comprobante: { descripcion, señales },
      pedido,
      faltante,
    });
  }

  const resumenImagen = `[comprobante] ${[descripcion.banco, descripcion.referencia].filter(Boolean).join(" ")}`;
  return imageReply(message, respuestaComprobanteRecibido(config), resumenImagen, sessionRepo, now);
}

export async function handleIncoming(
  message: IncomingMessage,
  config: BusinessConfig,
  repo: LeadRepository,
  now: Date = new Date(),
  llm?: ILLMProvider,
  sessionRepo?: SessionRepository,
  calendar?: CalendarApi,
  notifier?: OwnerNotifier,
  /** T-21: repositorio de stock — sin él, un pedido se confirma sin validar inventario (comportamiento de antes del PR4). */
  inventory?: InventoryRepository,
  /** UUID real del negocio en Supabase, o su slug como fallback — ver `negocio` en `AiUsageEntry`. */
  negocioParaStock?: string,
  /** T-23.5: sin esto, un mensaje con foto cae directo al mensaje de respaldo (nunca al funnel de texto de una vez). */
  mediaDownloader?: MediaDownloader,
  /** T-24.4: sin esto, un comprobante de pago no se guarda ni se cruza contra señales (igual se le avisa a la dueña). */
  comprobantes?: ComprobanteRepository,
  /** T-24.5: sin esto, `config.pagos.wompi.enabled` no tiene efecto — el pedido cae al camino de antes (comprobante o SÍ/NO plano). */
  paymentGateway?: PaymentGateway,
  /** T-30: sin esto, los pedidos no se registran como entidad (sin número) — el resto sigue igual. */
  pedidos?: PedidoRepository,
): Promise<HandleResult> {
  // T-46: una nota de voz se transcribe ANTES de todo lo demás y desde acá
  // sigue como un mensaje escrito — el agente, el funnel y las reglas no
  // necesitan saber que fue un audio. Si no se pudo escuchar, se le pide que
  // lo escriba en vez de adivinar.
  if (message.audio) {
    const audio = mediaDownloader ? await mediaDownloader(message.audio.mediaId, "audio") : null;
    const texto = audio && llm?.transcribeAudio ? await llm.transcribeAudio(audio) : null;
    if (!texto) return { messages: [{ to: message.from, text: FALLBACK_AUDIO }], modo: "guiado" };
    message = { ...message, text: texto, audio: undefined };
  }

  let existing = await repo.findByContact(message.businessSlug, message.from);
  // T-121: se toma acá porque `existing` se reasigna más abajo (cierres,
  // vencimientos); lo que importa es si el contacto ya había escrito antes.
  const clienteNuevo = existing === null;

  // T-155: la dueña está atendiendo a este cliente. El asistente no
  // responde, ni a fotos; el mensaje queda en el historial para que ella lo
  // vea en Conversaciones. El lead NO se guarda: si la dueña lo reactiva
  // mientras tanto, este guardado no debe pisarlo.
  if (enAtencionHumana(existing, now)) {
    if (sessionRepo) {
      const session = await getOrCreateSession(sessionRepo, message, false);
      session.history.push({ role: "user", text: message.text || (message.image ? "[foto]" : ""), timestamp: message.timestamp });
      await sessionRepo.save(session);
    }
    return { messages: [], modo: "guiado" };
  }
  // T-240: sin pausa vigente, las fechas viejas no deben volver a la base con
  // el guardado de este turno (ver `olvidarPausaVencida`).
  olvidarPausaVencida(existing, now);

  // T-155: pide hablar con una persona. Solo si hay a quién avisarle: sin
  // número de Notificaciones, callarse dejaría al cliente sin nadie.
  if (!message.image && notifier && config.notifyPhoneNumber && pideHablarConPersona(message.text)) {
    const lead = existing ?? createLead(message, now);
    lead.atencionHumanaDesde = now.toISOString();
    lead.lastInboundAt = message.timestamp;
    lead.updatedAt = now.toISOString();
    await repo.save(lead);
    try {
      await notifier.send(
        avisoDuena(config, textoAvisoDuena(config, lead, message.text), lead, "pidió hablar con una persona")!,
      );
    } catch (err) {
      console.error("[Atención] no se pudo avisar a la dueña que un cliente pidió una persona:", err);
    }
    const respuesta = mensajeAlCliente(config);
    if (sessionRepo) {
      const session = await getOrCreateSession(sessionRepo, message, false);
      session.history.push({ role: "user", text: message.text, timestamp: message.timestamp });
      session.history.push({ role: "assistant", text: respuesta, timestamp: now.toISOString() });
      await sessionRepo.save(session);
    }
    return { messages: [{ to: message.from, text: respuesta }], modo: "guiado" };
  }

  // T-154: el cliente está contestando lo que el negocio pide después del
  // pago (perfil, código…). Lo toma el código, antes de la IA, para que la
  // respuesta llegue tal cual a la dueña. "Empezar de nuevo" no cuenta como
  // respuesta: corta las preguntas y sigue la conversación normal.
  if (existing && !message.image && message.text.trim() && esperandoDatosPostPago(existing, config, now)) {
    if (isResetRequest(message.text)) {
      existing.datosPostPago = null;
    } else {
      const lead = existing;
      const resultado = registrarDatoPostPago(lead, config, message.text);
      lead.lastInboundAt = message.timestamp;
      lead.updatedAt = now.toISOString();
      await repo.save(lead);
      if (resultado.tipo === "completo" && notifier && config.notifyPhoneNumber) {
        try {
          await notifier.send(
            avisoDuena(config, resultado.aviso, lead, resultado.motivo)!,
          );
        } catch (err) {
          console.error("[Pedidos] no se pudo mandar a la dueña los datos después del pago:", err);
        }
      }
      if (sessionRepo) {
        const session = await getOrCreateSession(sessionRepo, message, false);
        session.history.push({ role: "user", text: message.text, timestamp: message.timestamp });
        session.history.push({ role: "assistant", text: resultado.texto, timestamp: now.toISOString() });
        await sessionRepo.save(session);
      }
      return { messages: [{ to: message.from, text: resultado.texto }], modo: "guiado" };
    }
  }

  // T-23.5/T-24.4: un mensaje con imagen es un camino aparte, completamente
  // distinto del funnel de cita/pedido de texto. Dos sub-caminos según el
  // estado del lead: si el negocio pide comprobante (`config.pagos`) y el
  // pedido ya está "esperando_aprobacion", la foto es un COMPROBANTE DE PAGO
  // (T-24.4); si no, es una foto de PRODUCTO (T-23.5) — ninguno de los dos
  // toca el resto del ciclo de vida del lead ni lo persiste por sí solo.
  if (message.image) {
    const esperandoComprobante =
      existing !== null &&
      existing.stage === "esperando_aprobacion" &&
      config.pagos?.requiereComprobante === true &&
      (existing.items?.length ?? 0) > 0;

    if (esperandoComprobante && llm && mediaDownloader) {
      return handlePaymentReceiptMessage(
        message,
        config,
        existing!,
        llm,
        sessionRepo,
        mediaDownloader,
        notifier,
        comprobantes,
        negocioParaStock,
        now,
        pedidos,
      );
    }
    if (llm && mediaDownloader) {
      return handleImageMessage(message, config, llm, sessionRepo, mediaDownloader, now);
    }
    return { messages: [{ to: message.from, text: FALLBACK_VISION }], modo: "guiado" };
  }

  // T-67: si al cliente se le pidió la cuenta para devolverle la plata de un
  // pedido rechazado, un mensaje con número de cuenta es esa respuesta. Se
  // mira ANTES que el agente: si no, "Nequi 3001234567" se tomaría como un
  // pedido nuevo o una charla suelta. Cualquier otro mensaje sigue normal.
  if (existing && pedidos && message.text && pareceCuenta(message.text)) {
    const resultado = await anotarCuentaDevolucion(message, config, existing, pedidos, notifier, sessionRepo, now);
    if (resultado) return resultado;
  }

  // T-20: si la cita del lead ya se cumplió (pasó su fecha, o pasaron los 7
  // días sin fecha exacta), se cierra ANTES de que el agente o el motor
  // determinista vean el mensaje — así los dos caminos reciben al cliente
  // como alguien que vuelve, no como una cita pendiente de hace semanas.
  const seCerroPorCumplida =
    existing !== null && citaCumplida(existing, now, config.timezone ?? DEFAULT_TIMEZONE);
  if (existing && seCerroPorCumplida) {
    existing = cerrarCitaCumplida(existing, now);
  }

  // T-21/PR5: un pedido YA ACEPTADO por la dueña muere de una — a diferencia
  // de una cita, no hay "cuándo se entregó" que esperar (ver
  // `pedido-lifecycle.ts`). El próximo mensaje del cliente arranca de cero,
  // nunca ve el recordatorio de "pedido vigente".
  const seCerroPedido = existing !== null && pedidoFinalizado(existing);
  if (existing && seCerroPedido) {
    existing = cerrarPedidoFinalizado(existing, now);
  }

  // T-32: un pedido que esperaba el pago hace más de un día vence — sus
  // unidades vuelven al stock y el cliente arranca de cero. Un pedido con
  // comprobante (`por_verificar`) nunca vence solo: lo decide la dueña.
  if (existing && existing.stage === "esperando_aprobacion" && pedidos) {
    try {
      const pedido = await pedidos.abiertoDeLead(existing.id);
      if (pedido && pagoVencido(pedido.estado, pedido.creadoEn, now)) {
        await vencerPedido(pedidos, inventory, pedido, negocioParaStock ?? config.slug, config.services);
        existing = soltarPedidoDelLead(existing);
      }
    } catch (err) {
      console.error("[Pedidos] no se pudo revisar el vencimiento del pedido:", err);
    }
  }

  // T-20: reinicio por inactividad (24h). Dos cosas separadas (ver
  // `session-lifecycle.ts`): el hilo de charla se vacía SIEMPRE que pasó el
  // umbral (se mide sobre `lastInboundAt`, existe con o sin IA); los datos
  // capturados solo se resetean si el lead quedó a medias — una cita ya
  // confirmada nunca se toca acá. El `!seCerroPorCumplida` evita pisar el
  // cierre de arriba: ese ya dejó al lead en "recurrente"/"inicio", y esta
  // limpieza (pensada para el que quedó a medias) lo mandaría a "nuevo".
  const reiniciarHilo = existing !== null && inactivo(existing.lastInboundAt, now);
  if (existing && reiniciarHilo && !seCerroPorCumplida && reseteablePorInactividad(existing)) {
    existing = { ...existing };
    limpiarDatosCapturados(existing);
  }

  // Para canales sin persona propia (ej. "mock"), se usa la de whatsapp como fallback.
  const persona = config.personas?.[message.channel] ?? config.personas?.whatsapp;
  const modoAgente = config.ai?.enabled !== false && (config.ai?.modo ?? "agente") === "agente";

  // T-142: "¿y al por mayor?" en el modo guiado. El motor no tiene un paso
  // para eso, y los precios al mayor solo se dan a quien los pide; con IA,
  // el agente los tiene en el prompt y contesta en contexto. No toca el
  // estado del lead: si estaba armando un pedido, sigue donde iba.
  if (!modoAgente && message.text && preguntaPorMayor(message.text) && vendeAlMayor(config)) {
    const lead = existing ?? createLead(message, now);
    lead.lastInboundAt = message.timestamp;
    lead.updatedAt = now.toISOString();
    await repo.save(lead);
    const respuesta = respuestaPreciosMayor(config, (precio) => formatPrice(config, precio));
    if (sessionRepo) {
      const sesion = await getOrCreateSession(sessionRepo, message, false);
      sesion.history.push({ role: "user", text: message.text, timestamp: message.timestamp });
      sesion.history.push({ role: "assistant", text: respuesta, timestamp: now.toISOString() });
      await sessionRepo.save(sesion);
    }
    return { messages: [{ to: message.from, text: respuesta }], modo: "guiado" };
  }

  let result: ReturnType<typeof respond> | null = null;
  let usedAgent = false;
  let session: SessionMemory | undefined;
  let motivoFallback: string | undefined;
  // T-198: la IA ve las unidades que quedan después de las ventas, no las que
  // escribió la dueña. T-219: el motor sin IA también, para no ofrecer ni
  // anotar una talla que ya se vendió. Se lee una sola vez por mensaje.
  let configConStock: BusinessConfig | undefined;
  const conStock = async () =>
    (configConStock ??= inventory ? await conStockReal(config, inventory, negocioParaStock ?? config.slug) : config);

  if (modoAgente) {
    if (llm && sessionRepo && persona) {
      // T-55: "empezar de nuevo" también vacía el historial de charla — si
      // no, la IA seguía viendo el nombre y el pedido viejos en la
      // conversación aunque los datos guardados ya estuvieran en blanco.
      session = await getOrCreateSession(sessionRepo, message, reiniciarHilo || isResetRequest(message.text));
      // T-238: la ficha del cliente (lo que ya compró). Si la base no
      // responde, se atiende igual, solo que sin esa memoria.
      const compras =
        existing && pedidos
          ? comprasAnteriores(
              await pedidos.ultimosDeLead(existing.id, MAX_COMPRAS * 2).catch((err: unknown) => {
                console.error("[Agent] no se pudieron leer las compras anteriores del cliente:", err);
                return [];
              }),
              config.timezone,
            )
          : [];
      result = await runAgentTurn(existing, message, await conStock(), llm, persona, session.history, now, compras);
      usedAgent = result !== null;
      if (!usedAgent) {
        motivoFallback = "la IA no devolvió un turno válido para este mensaje (ver logs)";
      }
    } else {
      motivoFallback = "faltan requisitos del modo agente (IA, sesión o persona configurada)";
    }
  }

  // T-227: si la IA falló, el motor igual sabe qué foto cita el cliente
  // (el historial con los ids de las fotos ya se leyó para el agente).
  const contextoRespaldo = { productoCitado: productoCitado(session?.history ?? [], message.respondeA) };
  if (!result) {
    result = respond(existing, message, await conStock(), now, contextoRespaldo);
  }

  // T-205: el cliente mandó sus datos para cerrar (cierre a la manera de la
  // tienda). La dueña recibe el pedido por WhatsApp y sigue ella: cotiza el
  // envío y manda la guía. El asistente se pausa con ese cliente para no
  // cruzarse con ella. Sin número de Notificaciones no hay a quién pasárselo:
  // queda en el registro y el asistente sigue atendiendo.
  if (result.cierreTienda) {
    console.log(`[Cierre] ${config.slug}: datos de cierre completos de un cliente`);
    const negocioStock = negocioParaStock ?? config.slug;
    const itemsCierre = result.lead.items ?? [];
    // T-230: el cierre de la tienda reserva las unidades, igual que el cierre
    // con "¿confirma?" (T-21). Antes el pedido pasaba a la dueña sin tocar el
    // inventario: las ventas del asistente nunca descontaban nada y dos
    // clientas podían cerrar la misma última unidad. Es UNA llamada atómica
    // (total y cada talla): si algo no alcanza, no se descuenta nada.
    let alcanza = true;
    let restante: { serviceId: string; stock: number }[] | undefined;
    if (inventory && itemsCierre.length > 0) {
      try {
        const reserva = await inventory.decrementCart(negocioStock, lineasDeStock(itemsCierre, config.services));
        if (reserva.ok) {
          restante = reserva.restante;
        } else {
          alcanza = false;
          // Se le dice al cliente qué se acabó y la venta sigue con él: no se
          // le pasa a la dueña un pedido que no se puede cumplir.
          const nombres = nombresDeFaltantes(reserva.faltantes ?? [], config.services).join(", ");
          result.lead.stage = "carrito_abierto";
          result.messages = [
            {
              to: message.from,
              text: segunTrato(
                tratoDe(config),
                `Uy, mientras tanto se nos acabó: ${nombres}. ¿Ajustamos la cantidad o le muestro otra opción? 🙏`,
                `Uy, mientras tanto se nos acabó: ${nombres}. ¿Ajustamos la cantidad o te muestro otra opción? 🙏`,
              ),
            },
          ];
        }
      } catch (err) {
        // Si el inventario no responde, el pedido pasa igual: perder la venta
        // es peor que una unidad de más, y el monitor de T-226 avisa la falla.
        registrarFallaInventario("reservar las unidades del cierre de la tienda", err);
      }
    }
    if (alcanza) {
      // T-230: el pedido queda en el panel (Pedidos) con las unidades
      // reservadas. Si al final no se concreta, la dueña lo rechaza ahí y las
      // unidades vuelven al inventario (T-32).
      const pedido = await crearPedidoDelCarrito(
        pedidos,
        result.lead,
        config,
        negocioStock,
        "por_verificar",
        inventory !== undefined && itemsCierre.length > 0,
      );
      if (notifier && config.notifyPhoneNumber) {
        result.lead.atencionHumanaDesde = now.toISOString();
        try {
          const alertas = inventory ? await alertasDeStockBajo(inventory, negocioStock, config, restante) : [];
          const texto = textoCierreDuena(config, result.lead, result.cierreTienda);
          await notifier.send(
            avisoDuena(
              config,
              [pedido ? `Pedido #${pedido.numero}` : "", texto, ...alertas].filter(Boolean).join("\n"),
              { ...result.lead, name: result.cierreTienda.nombre ?? result.lead.name },
              motivoCierreDuena(config, itemsCierre, result.cierreTienda),
            )!,
          );
        } catch (err) {
          console.error("[Cierre] no se pudo avisar a la dueña:", err);
        }
      }
      // T-230: el carrito ya es el pedido. Si quedara en la conversación, un
      // segundo cierre (el cliente vuelve a mandar sus datos) reservaría las
      // mismas unidades otra vez.
      if (pedido || inventory) result.lead.items = undefined;
    }
  }

  // T-202: la IA pasó la conversación a la dueña (descuento, queja, algo que
  // no puede resolver). Mismo camino que T-155: se pausa el asistente con
  // este cliente y se le avisa a la dueña. Sin número de Notificaciones no se
  // pausa: dejaría al cliente esperando a alguien que nunca se entera.
  if (result.pasarAPersona !== undefined && notifier && config.notifyPhoneNumber) {
    result.lead.atencionHumanaDesde = now.toISOString();
    try {
      await notifier.send(
        avisoDuena(
          config,
          textoAvisoDuena(config, result.lead, `${message.text} (motivo: ${result.pasarAPersona})`),
          result.lead,
          `necesita que una persona lo atienda: ${result.pasarAPersona}`,
        )!,
      );
    } catch (err) {
      console.error("[Atención] no se pudo avisar a la dueña del paso a persona:", err);
    }
  }

  // T-199: lo que el asistente no supo responder le llega a la dueña. Sin
  // número de Notificaciones solo queda en el registro: el cliente igual
  // recibió "lo consulto con la tienda", y la dueña lo ve en Conversaciones.
  for (const pregunta of result.consultasTienda ?? []) {
    console.log(`[Consulta] ${config.slug}: el asistente no supo responder "${pregunta.slice(0, 80)}"`);
    if (!notifier || !config.notifyPhoneNumber) continue;
    try {
      await notifier.send(
        avisoDuena(
          config,
          textoConsultaDuena(config, result.lead, pregunta),
          result.lead,
          `necesita una respuesta de la tienda: «${pregunta}»`,
        )!,
      );
    } catch (err) {
      console.error("[Consulta] no se pudo avisar a la dueña:", err);
    }
  }

  // Red de seguridad del motor determinista (solo si NO se usó el agente:
  // el agente ya razona con IA, no necesita este segundo intento). El motor
  // no reconoció el mensaje — si hay IA, le pedimos que lo traduzca a una
  // opción real del negocio y corremos el motor de nuevo UNA sola vez con
  // esa traducción — nunca en bucle, y nunca aceptando algo inventado (ver
  // `parseInterpretation`).
  if (!usedAgent && result.unrecognized && llm) {
    const options = interpretableOptions(existing?.stage, config);
    if (options.length > 0) {
      try {
        const interpreted = await llm.interpret({
          text: message.text,
          options,
          stage: existing?.stage ?? "inicio",
          history: [],
        });
        if (interpreted) {
          result = respond(existing, { ...message, text: interpreted }, await conStock(), now, contextoRespaldo);
        }
      } catch (err) {
        console.error("[AI] interpret falló, sigue con el fallback:", err);
      }
    }
  }

  const { lead } = result;
  let { messages } = result;
  // T-120: antes de los avisos de abajo, para que el de la dueña ya diga de
  // qué anuncio vino. `createLead` lo pone en un lead nuevo; esto cubre al
  // lead que ya existía y llega ahora desde un anuncio (solo si no tenía).
  registrarOrigen(lead, message.origen);

  // T-20: si ESTE turno capturó una fecha nueva (cambió respecto a la que
  // tenía el lead antes de procesar el mensaje), resolverla a ISO real y
  // validarla contra el horario de atención — ANTES de persistir, para que
  // ni el agente ni el motor determinista puedan dejar pasar una cita fuera
  // de horario. Corre para los dos modos: ambos escriben `lead.tentativeDate`
  // directo (`responder.ts`/`agent.ts`), así que comparar contra `existing`
  // alcanza sin necesidad de que cada uno avise por separado.
  const fechaNueva = lead.tentativeDate && lead.tentativeDate !== existing?.tentativeDate;
  if (fechaNueva && llm) {
    const timezone = config.timezone ?? DEFAULT_TIMEZONE;
    try {
      const startISO = await llm.extractDateTime({
        text: lead.tentativeDate!,
        nowISO: now.toISOString(),
        timezone,
      });
      // Sin ISO (fecha ambigua) no hay nada contra qué validar — se acepta
      // igual que antes de T-20; `scheduleConfirmedAppointment` deja la nota
      // de "agendar manualmente" si esto sigue sin resolverse al confirmar.
      lead.appointmentAt = startISO ?? undefined;
      if (startISO) {
        const service = config.services.find((s) => s.id === lead.serviceId);
        const resultado = validarCita(startISO, service?.durationMinutes ?? 0, config.horarios, timezone);
        if (!resultado.ok) {
          lead.stage = "esperando_fecha";
          lead.tentativeDate = undefined;
          lead.appointmentAt = undefined;
          messages = [{ to: message.from, text: resultado.alternativa }];
        }
      }
    } catch (err) {
      console.error("[AI] extractDateTime falló al validar el horario, sigue sin validar:", err);
    }
  }

  // Side-effects al CONFIRMAR (transición a datos_completos): agendar en el
  // calendario del negocio y avisarle a la dueña por WhatsApp. Se detecta la
  // transición, no el estado, para no repetirlos en mensajes posteriores.
  // Funciona igual para ambos modos: el agente también deja `lead.stage`
  // en "datos_completos" al confirmar (ver `agent.ts`). Se calcula DESPUÉS
  // de la validación de horario de arriba, que puede haber revertido el
  // stage a `esperando_fecha` si la cita no era válida.
  const justConfirmed =
    existing?.stage !== "datos_completos" && lead.stage === "datos_completos";
  if (justConfirmed) {
    // T-20: siempre, incluso sin `calendar`/`llm` (un negocio sin IA nunca va
    // a tener `appointmentAt`, pero necesita `confirmedAt` para que el cierre
    // automático de la cita — que a falta de fecha exacta se basa en "hace
    // cuántos días se confirmó" — funcione igual). Un pedido NUNCA llega acá
    // directo desde T-21/PR5 (pasa primero por `esperando_aprobacion`, ver
    // abajo) — este bloque queda tal cual estaba para la cita.
    lead.confirmedAt = now.toISOString();
    if (calendar && llm) {
      await scheduleConfirmedAppointment(lead, config, now, llm, calendar);
    }
    if (notifier && config.notifyPhoneNumber) {
      await notifyOwner(lead, config, notifier);
    }
  }

  // T-21/PR5: el cliente acaba de confirmar un PEDIDO — antes de avisarle a
  // la dueña, se valida/descuenta el stock (mismo criterio que el PR4, mudado
  // acá: ahora el "confirmado" real es que la dueña acepte, no que el
  // cliente diga "sí"). Si no alcanza, se REVIERTE lo que ya aplicó el motor
  // (determinista o agente) — nunca se le pide a la dueña que apruebe algo
  // que no se puede cumplir.
  const justRequestedApproval =
    existing?.stage !== "esperando_aprobacion" && lead.stage === "esperando_aprobacion";
  if (justRequestedApproval) {
    if (config.pagos?.wompi?.enabled && paymentGateway) {
      // T-24.5, Nivel 2: EL STOCK NO SE TOCA ACÁ — a diferencia de los otros
      // dos caminos, recién se descuenta cuando llega el webhook APPROVED
      // verificado (`handleWompiWebhookEvent`). Si se descontara ahora, un
      // pago que nunca se completa dejaría el stock reservado para siempre
      // sin que nadie lo libere.
      const pedidoWompi = await crearPedidoDelCarrito(
        pedidos,
        lead,
        config,
        negocioParaStock ?? config.slug,
        "esperando_pago",
        false,
      );
      const total = totalPedido(lead.items!, config.services, config, lead.entrega);
      const link = paymentGateway.buildPaymentLink({
        // T-34: la referencia es el PEDIDO, no el lead. El id del lead se
        // repite en todos los pedidos de un cliente, así que un link viejo
        // podía confirmar el pedido nuevo. Sin tabla de pedidos, el lead.
        reference: pedidoWompi?.id ?? lead.id,
        amountInCents: Math.round(total * 100),
        currency: config.currency,
        redirectUrl: config.pagos.wompi.redirectUrl,
      });
      const resumenPedido = resumenCarrito(lead.items!, config.services, config, lead.entrega);
      messages = [
        {
          to: message.from,
          text: `${resumenPedido}\n\nPague aquí para confirmar su pedido: ${link}`,
        },
      ];
    } else {
      let stockOk = true;
      let restante: { serviceId: string; stock: number }[] | undefined;
      if (inventory) {
        const resultado = await inventory.decrementCart(
          negocioParaStock ?? config.slug,
          lineasDeStock(lead.items!, config.services),
        );
        if (!resultado.ok) {
          stockOk = false;
          // T-179: "Jean recto (talla 6)": la talla que se acabó, que es lo que el cliente puede cambiar.
          const nombres = nombresDeFaltantes(resultado.faltantes ?? [], config.services).join(", ");
          // Mismo criterio que `limpiarDatosCapturados`: reset de estado
          // manejado por el motor, no una transición del usuario — se asigna
          // directo en vez de pasar por `transition()`.
          lead.state = existing?.state ?? "interesado";
          lead.stage = "carrito_abierto";
          messages = [
            {
              to: message.from,
              text: `Uy, justo se nos acabó el stock de: ${nombres}. Ajuste la cantidad o elija otra cosa y seguimos 🙏`,
            },
          ];
        } else {
          restante = resultado.restante;
        }
      }

      if (stockOk) {
        // T-30: el pedido nace acá, con el stock ya reservado. Con
        // comprobante, espera el pago; sin él, va directo a la dueña.
        const pedido = await crearPedidoDelCarrito(
          pedidos,
          lead,
          config,
          negocioParaStock ?? config.slug,
          config.pagos?.requiereComprobante ? "esperando_pago" : "por_verificar",
          inventory !== undefined,
        );
        if (config.pagos?.requiereComprobante) {
          // T-24.4: reemplaza el disparador de SÍ/NO plano — no se avisa a la
          // dueña todavía, se le pide el comprobante al cliente. Recién cuando
          // llega la foto (`handlePaymentReceiptMessage`) se le avisa a ella.
          // T-166: sin moneda dicha, el total en cada moneda y todas las
          // cuentas agrupadas por la que reciben: el cliente paga con la que
          // quiera. Si dijo una (T-164), solo esa: total y cuentas.
          const totales = totalesPorMoneda(lead.items!, config, lead.entrega);
          const variasMonedas = !lead.monedaPago && totales.length > 1;
          const resumenPedido = resumenDelPedido(lead.items!, config, lead.entrega, lead.monedaPago);
          const datosPago = variasMonedas
            ? textoCuentasPorMoneda(config.pagos, totales, config.currency, config.locale)
            : textoCuentasPago(config.pagos, { moneda: lead.monedaPago ?? config.currency, principal: config.currency });
          const plantillaPedir =
            config.messages.pedirComprobante ??
            (datosPago
              ? variasMonedas && gruposDeCuentas(config.pagos, totales, config.currency).length > 1
                ? DEFAULT_PEDIR_COMPROBANTE_VARIAS_MONEDAS
                : DEFAULT_PEDIR_COMPROBANTE_CON_DATOS
              : DEFAULT_PEDIR_COMPROBANTE);
          // Un mensaje propio que no nombra {{datosPago}} igual recibe los
          // datos al final: sin ellos el cliente no tiene cómo pagar.
          const pedirTexto =
            render(plantillaPedir, { nombre: lead.name ?? "", datosPago }) +
            (datosPago && !plantillaPedir.includes("{{datosPago}}") ? `\n\n${datosPago}` : "");
          messages = [{ to: message.from, text: [resumenPedido, pedirTexto].filter(Boolean).join("\n\n") }];
          // T-45: el QR va aparte y después del texto, para que el cliente
          // lea primero el total y las cuentas, y escanee si le queda más cómodo.
          if (config.pagos?.qrUrl) {
            messages.push({ to: message.from, text: "O escanee este QR para pagar 👆", imagenUrl: config.pagos.qrUrl });
          }
        } else if (notifier && config.notifyPhoneNumber) {
          const alertasStockBajo = inventory
            ? await alertasDeStockBajo(inventory, negocioParaStock ?? config.slug, config, restante)
            : [];
          await avisarPedidoNuevo(lead, config, notifier, pedidos, negocioParaStock ?? config.slug, {
            pidiendoAprobacion: true,
            alertasStockBajo,
            pedido,
          });
        }
      }
    }
  }

  // T-106: el cliente escribió, así que la cuenta de seguimientos vuelve a
  // cero (máximo 2 por cada silencio suyo). Si pidió que no le escriban, no
  // recibe más seguimientos automáticos.
  if (lead.followUpsSent.length) lead.followUpsSent = [];
  if (pideNoContactar(message.text)) lead.noContactar = true;

  // T-121: el catálogo en PDF va al final, detrás del saludo o la respuesta,
  // en los dos modos. Lo decide `mensajeCatalogo` (al saludar o si lo pidió).
  // T-182: el historial de ESTA conversación (se vacía al reiniciar) dice si el PDF ya salió.
  const catalogoYaEnviado = (session?.history ?? []).some((t) => t.role === "assistant" && t.text === TEXTO_CATALOGO);
  // T-204: si lo que pidió está en el catálogo, se le responde con eso y no con el PDF entero.
  const pideAlgoQueHay = buscarProductos(availableServices(config.services), { mensaje: message.text }).productos.length > 0;
  const catalogo = mensajeCatalogo(
    config,
    message.from,
    message.text,
    clienteNuevo || isResetRequest(message.text),
    catalogoYaEnviado && !isResetRequest(message.text),
    pideAlgoQueHay,
  );
  if (catalogo) messages.push(catalogo);

  await repo.save(lead);

  if (usedAgent) {
    // La respuesta ya la redactó el agente: no se vuelve a reformular con
    // enhance(). Solo se persiste el historial para el contexto del próximo turno.
    if (session && sessionRepo) {
      session.history.push({ role: "user", text: message.text, timestamp: message.timestamp });
      for (const m of messages) {
        // T-203: la foto queda con su producto; el canal le pone el id del
        // mensaje después de mandarla (`anotarFotos`), sobre ESTE turno.
        session.history.push({
          role: "assistant",
          text: m.servicioFoto ? `[foto] ${m.text}` : m.text,
          timestamp: now.toISOString(),
          ...(m.servicioFoto && { servicioFoto: m.servicioFoto }),
        });
      }
      await sessionRepo.save(session);
    }
    return {
      messages,
      modo: "agente",
      ...(result.diagnostico && { diagnostico: result.diagnostico }),
      ...((result.consultasTienda?.length ?? 0) > 0 && {
        consultasTienda: result.consultasTienda!.map((pregunta) => ({
          pregunta,
          contacto: result.lead.contact,
          ...(result.lead.name && { cliente: result.lead.name }),
        })),
      }),
    };
  }

  // Modo guiado: con el "cerebro con IA" apagado, o sin persona/sessionRepo,
  // no se reformula (solo plantillas y reglas).
  if (!llm || !sessionRepo || !persona || config.ai?.enabled === false) {
    return { messages, modo: "guiado", motivoFallback };
  }

  // T-209: si el negocio usa el agente y este turno falló (la IA tardó o no
  // devolvió un turno válido), el borrador del motor sale TAL CUAL. En el
  // examen, la reformulación con IA de ese borrador leyó la pregunta del
  // cliente en el historial ("¿la tela es estrés o rígido?") y agregó "la tela
  // es stretch", un dato que no existe. Un mensaje más seco pero cierto es
  // mejor que uno amable con un dato inventado. El modo guiado elegido a
  // propósito sigue reformulando como siempre.
  if (motivoFallback) {
    const sesion = session ?? (await getOrCreateSession(sessionRepo, message, reiniciarHilo));
    sesion.history.push({ role: "user", text: message.text, timestamp: message.timestamp });
    for (const m of messages) sesion.history.push({ role: "assistant", text: m.text, timestamp: now.toISOString() });
    await sessionRepo.save(sesion);
    return { messages, modo: "guiado", motivoFallback };
  }

  const sessionParaEnhance = session ?? (await getOrCreateSession(sessionRepo, message, reiniciarHilo));

  sessionParaEnhance.history.push({
    role: "user",
    text: message.text,
    timestamp: message.timestamp,
  });

  const enhanced: OutgoingMessage[] = [];
  for (const msg of messages) {
    // T-45: el pie de una imagen (el QR de pago) es fijo y corto; reformularlo
    // gasta una llamada a la IA sin mejorar nada. Igual el del catálogo (T-121).
    if (msg.imagenUrl || msg.documento) {
      enhanced.push(msg);
      continue;
    }
    const reformulado = await llm.enhance({
      businessName: config.name,
      persona,
      history: sessionParaEnhance.history,
      draftResponse: msg.text,
      stage: lead.stage,
      knowledge: config.ai?.knowledge,
    });
    // T-98: la IA solo cambia el tono. Si su versión trae un monto, un
    // número de cuenta o una promesa que el borrador no tenía (inyección por
    // el historial del cliente), se manda el borrador del sistema tal cual.
    const segura = reformulacionSegura(msg.text, reformulado, config);
    if (!segura) console.error("[AI] la reformulación cambió datos del mensaje; se manda el borrador del sistema");
    const text = segura ? reformulado : msg.text;
    enhanced.push({ ...msg, text });
    sessionParaEnhance.history.push({
      role: "assistant",
      text,
      timestamp: now.toISOString(),
    });
  }

  await sessionRepo.save(sessionParaEnhance);
  return { messages: enhanced, modo: "guiado", motivoFallback };
}

/**
 * Trae (o crea) la sesión del contacto y, si tocaba reiniciar el hilo por
 * inactividad (T-20), la devuelve con el historial vacío. Hay DOS lugares en
 * `handleIncoming` que necesitan la sesión (modo agente y `enhance()` del
 * guiado) — este helper evita que el reinicio del hilo quede cableado en uno
 * solo de los dos.
 */
async function getOrCreateSession(
  sessionRepo: SessionRepository,
  message: IncomingMessage,
  reiniciarHilo: boolean,
): Promise<SessionMemory> {
  const session = await sessionRepo.getOrCreate(
    message.businessSlug,
    message.from,
    message.channel,
  );
  if (reiniciarHilo) session.history = [];
  return session;
}

/**
 * Crea el evento de calendario para una cita recién confirmada.
 *
 * Resuelve la fecha (texto libre → ISO) con la IA y, si es válida, crea el
 * evento. Si la fecha es ambigua o la creación falla, NO rompe la conversación:
 * deja una nota en el lead (visible en el Sheet) para revisión manual.
 */
async function scheduleConfirmedAppointment(
  lead: Lead,
  config: BusinessConfig,
  now: Date,
  llm: ILLMProvider,
  calendar: CalendarApi,
): Promise<void> {
  const service = config.services.find((s) => s.id === lead.serviceId);
  if (!service || !lead.tentativeDate) return;

  const timezone = config.timezone ?? DEFAULT_TIMEZONE;
  try {
    // T-20: el turno que capturó la fecha ya la resolvió a ISO para
    // validarla contra el horario (ver el bloque `fechaNueva` en
    // `handleIncoming`) — se reusa ese resultado en vez de volver a llamar a
    // la IA por la misma fecha. Sigue resolviéndola acá como red de
    // seguridad (leads de antes de T-20, o algún camino que no haya pasado
    // por ese bloque).
    const startISO =
      lead.appointmentAt ??
      (await llm.extractDateTime({
        text: lead.tentativeDate,
        nowISO: now.toISOString(),
        timezone,
      }));
    if (!startISO) {
      lead.notes = `Cita sin fecha exacta: "${lead.tentativeDate}". Agendar manualmente.`;
      return;
    }
    lead.appointmentAt = startISO;
    const event = buildCalendarEvent(lead, service, startISO, timezone);
    await calendar.createEvent(event);
  } catch (err) {
    console.error("[Calendar] no se pudo agendar la cita:", err);
    lead.notes = `Error al agendar "${lead.tentativeDate}" en el calendario. Revisar manualmente.`;
  }
}

/**
 * Le avisa a la dueña/o por WhatsApp que se confirmó una cita/pedido.
 * No usa IA (mensaje interno, no de cara al cliente); si falla el envío no
 * rompe la conversación con el cliente, solo se registra el error.
 */
/** T-24.4: una línea legible con lo que se leyó del comprobante — nunca afirma que sea válido. */
function lineaComprobante(config: BusinessConfig, descripcion: PaymentReceiptDescription): string {
  const partes = [
    "Comprobante:",
    descripcion.banco,
    descripcion.referencia ? `ref ${descripcion.referencia}` : null,
    // T-165: en la moneda que trae el comprobante, que puede no ser la del pedido.
    descripcion.monto !== undefined
      ? formatoPrecioEntre(descripcion.monto, descripcion.moneda ?? config.currency, config.monedaDelNegocio ?? config.currency, config.locale)
      : null,
    descripcion.fechaISO ?? null,
  ].filter(Boolean);
  return partes.join(" ");
}

/**
 * T-153: a cuál de las cuentas del negocio llegó la plata. Con una sola
 * cuenta no hace falta decirlo. Si el comprobante muestra una cuenta ajena,
 * ya lo avisa la señal "destino no coincide": aquí no se repite.
 */
function lineaCuentaDestino(config: BusinessConfig, descripcion: PaymentReceiptDescription): string | null {
  const cuentas = cuentasDeConfig(config.pagos);
  if (cuentas.length < 2) return null;
  const r = cuentaDelPago(descripcion, cuentas);
  if (r.tipo === "cuenta") return `🏦 Llegó a: ${describirCuenta(r.cuenta)}`;
  if (r.tipo === "sin_datos") return "🏦 No se ve a cuál de sus cuentas llegó: revise sus bancos.";
  return null;
}

async function notifyOwner(
  lead: Lead,
  config: BusinessConfig,
  notifier: OwnerNotifier,
  opciones: {
    pidiendoAprobacion?: boolean;
    alertasStockBajo?: string[];
    /** T-24.4: si viene, se le muestran a la dueña los datos leídos del comprobante y las señales de riesgo (§1.7) — nunca un veredicto de validez. */
    comprobante?: { descripcion: PaymentReceiptDescription; señales: Señal[] };
    /**
     * T-30/T-31: el pedido del aviso. Con él, el aviso trae su número y los
     * botones "Aprobar #N" / "Rechazar #N" que llevan su id — la dueña decide
     * sobre ESTE pedido, nunca sobre "el más viejo".
     */
    pedido?: Pick<Pedido, "id" | "numero">;
    /**
     * T-66: cuánto falta pagar según los comprobantes. Con esto la dueña
     * tiene una tercera opción además de aprobar o rechazar: pedirle el resto.
     */
    faltante?: number;
  } = {},
): Promise<void> {
  // T-164/T-166: el aviso muestra el pedido en la moneda en que pagó (o dijo
  // que paga) el cliente; si todavía no se sabe, el total en cada moneda.
  const configNegocio = config;
  config = configDePago(config, lead.monedaPago);
  const pideResto = Boolean(opciones.pidiendoAprobacion && opciones.pedido && (opciones.faltante ?? 0) > 0);
  const service = config.services.find((s) => s.id === lead.serviceId);
  // T-21: un carrito (varios productos posibles) se resume aparte — no tiene
  // sentido reducirlo a "Servicio: <un nombre>" como una cita.
  const esPedido = (lead.items?.length ?? 0) > 0;
  const lines = [
    // T-21/PR5: un pedido todavía no está "confirmado" en este punto — recién
    // lo está cuando la dueña responde. El título no debe prometer de más.
    opciones.pidiendoAprobacion
      ? `🔔 ${config.name}: pedido ${opciones.pedido ? `#${opciones.pedido.numero} ` : ""}nuevo, esperando su aprobación`
      : `🔔 ${config.name}: confirmación nueva`,
    `Cliente: ${lead.name ?? lead.contact}`,
    // T-120: saber qué anuncio trajo el pedido le dice a la dueña cuál le rinde.
    lead.origen ? `Llegó por: ${describirOrigen(lead.origen)}` : null,
    esPedido ? resumenDelPedido(lead.items!, configNegocio, lead.entrega, lead.monedaPago) : null,
    !esPedido && service
      ? `${config.pedidos?.enabled ? "Pedido" : "Servicio"}: ${service.name}`
      : null,
    lead.entrega ? `Modalidad: ${lead.entrega}` : null,
    lead.direccion ? `Dirección: ${lead.direccion}` : null,
    !esPedido && lead.tentativeDate ? `Fecha/hora: ${lead.tentativeDate}` : null,
    opciones.comprobante ? lineaComprobante(config, opciones.comprobante.descripcion) : null,
    opciones.comprobante ? lineaCuentaDestino(config, opciones.comprobante.descripcion) : null,
    ...(opciones.comprobante?.señales.map((s) => `⚠️ ${s.detalle}`) ?? []),
    // T-31: un comprobante es una imagen, y una imagen se falsifica. Lo único
    // que verifica el pago es la app del banco de la dueña (§1.6 del plan).
    opciones.pidiendoAprobacion && opciones.comprobante
      ? "👀 Antes de aprobar, revise en la app de su banco que la plata llegó."
      : null,
    pideResto
      ? `💸 Faltan ${formatPrice(config, opciones.faltante!)}. Para pedírselos al cliente toque Pedir resto o responda RESTO ${opciones.pedido!.numero}.`
      : null,
    // Instrucción explícita — es lo que el webhook interpreta como la
    // respuesta de la dueña (ver `handleOwnerApproval`). Con número de
    // pedido, también funciona escrita si el teléfono no muestra botones.
    opciones.pidiendoAprobacion
      ? opciones.pedido
        ? `Toque Aprobar o Rechazar, o responda SÍ ${opciones.pedido.numero} / NO ${opciones.pedido.numero}.`
        : "Responda SÍ para aceptarlo o NO para rechazarlo."
      : null,
    // T-22.2: va en el MISMO mensaje que el aviso del pedido — un mensaje
    // aparte por cada venta que cruce el umbral sería el mismo ruido que la
    // alerta ya evita adentro de `alertasDeStockBajo`.
    ...(opciones.alertasStockBajo ?? []),
  ].filter((line): line is string => Boolean(line));

  // T-25: este aviso lo inicia el bot, no responde a un mensaje de la dueña,
  // así que si ella no escribió en las últimas 24h WhatsApp solo acepta una
  // plantilla aprobada. Se mandan los datos para rellenarla; el canal decide
  // si le hace falta (ver `channels/whatsapp/send.ts`). El detalle completo
  // —señales del comprobante, alertas de stock— solo entra en el texto libre:
  // la plantilla lleva lo mínimo para decidir, y su respuesta SÍ/NO reabre la
  // ventana para el resto de la conversación.
  const resumenCarritoTexto = esPedido
    ? resumenDelPedido(lead.items!, configNegocio, lead.entrega, lead.monedaPago)
    : (service?.name ?? lead.tentativeDate ?? "");
  // T-63: las alertas del comprobante van también en la plantilla. En la
  // prueba real un comprobante reciclado llegó por plantilla sin ningún ⚠️:
  // la dueña lo habría aprobado sin saber. Van al final del mismo parámetro
  // ({{3}}), porque el texto fijo de la plantilla ya está aprobado por Meta.
  const alertasPlantilla = opciones.comprobante?.señales.length
    ? ` · ⚠️ REVISAR: ${opciones.comprobante.señales.map((s) => s.detalle).join(" · ")}`
    : opciones.comprobante
      ? " · Revise en la app de su banco que llegó la plata"
      : "";
  // La plantilla aprobada solo tiene dos botones: pedir el resto va escrito.
  const restoPlantilla = pideResto
    ? ` · Faltan ${formatPrice(config, opciones.faltante!)}: para pedírselos responda RESTO ${opciones.pedido!.numero}`
    : "";
  const resumenPlantilla =
    (opciones.pedido ? `#${opciones.pedido.numero} · ${resumenCarritoTexto}` : resumenCarritoTexto) +
    alertasPlantilla +
    restoPlantilla;

  try {
    await notifier.send({
      to: config.notifyPhoneNumber!,
      text: lines.join("\n"),
      // T-212: para aprobar, la plantilla con botones; si es solo informativo,
      // la de aviso. Antes el informativo no tenía plantilla y se perdía.
      ...(opciones.pidiendoAprobacion
        ? { plantilla: "aprobacion" as const, plantillaParams: [config.name, lead.name ?? lead.contact, resumenPlantilla] }
        : {
            plantilla: "aviso" as const,
            plantillaParams: parametrosAviso(config, lead, `confirmación nueva: ${resumenPlantilla}`),
          }),
      botones:
        opciones.pidiendoAprobacion && opciones.pedido
          ? [
              { id: `${BOTON_APROBAR}${opciones.pedido.id}`, titulo: `Aprobar #${opciones.pedido.numero}` },
              { id: `${BOTON_RECHAZAR}${opciones.pedido.id}`, titulo: `Rechazar #${opciones.pedido.numero}` },
              ...(pideResto
                ? [{ id: `${BOTON_RESTO}${opciones.pedido.id}`, titulo: `Pedir resto #${opciones.pedido.numero}` }]
                : []),
            ]
          : undefined,
    });
  } catch (err) {
    console.error("[Notify] no se pudo avisar a la dueña por WhatsApp:", err);
  }
}

/** T-39: si el negocio no eligió cada cuánto, un resumen cada 10 minutos. */
const DEFAULT_MINUTOS_RESUMEN = 10;

/**
 * T-39: aviso de pedido nuevo según el modo que eligió la dueña. En "cada
 * pedido" es el aviso completo con botones de siempre. En "resumen", a lo
 * sumo un mensaje cada N minutos con cuántos pedidos esperan — el detalle
 * está en el panel. La excepción es un comprobante con señal de riesgo alta:
 * ese avisa en el acto, porque es justo el que no puede esperar a que ella
 * abra el panel.
 */
async function avisarPedidoNuevo(
  lead: Lead,
  config: BusinessConfig,
  notifier: OwnerNotifier,
  pedidos: PedidoRepository | undefined,
  negocio: string,
  opciones: Parameters<typeof notifyOwner>[3],
): Promise<void> {
  const riesgoAlto = opciones?.comprobante?.señales.some((s) => s.nivel === "alta") ?? false;
  if (config.avisos?.modo !== "resumen" || !pedidos || !opciones?.pedido || riesgoAlto) {
    await notifyOwner(lead, config, notifier, opciones);
    return;
  }
  try {
    const toca = await pedidos.reclamarAvisoResumen(negocio, config.avisos.cadaMinutos ?? DEFAULT_MINUTOS_RESUMEN);
    if (!toca) return; // ya se le mandó un resumen hace poco: lo ve en el panel
    const pendientes = (await pedidos.pendientesDeDecision(negocio)).length || 1;
    const texto = `🔔 ${config.name}: ${pendientes === 1 ? "tiene 1 pedido" : `tiene ${pendientes} pedidos`} por verificar. Revíselos en Aurela → Pedidos.`;
    await notifier.send({
      to: config.notifyPhoneNumber!,
      text: texto,
      plantilla: "aprobacion",
      plantillaParams: [config.name, "varios clientes", `${pendientes} pedido(s) por verificar, revíselos en el panel`],
    });
  } catch (err) {
    // Si el resumen falla, mejor un aviso de más que uno de menos.
    console.error("[Notify] falló el aviso en modo resumen, se manda el aviso completo:", err);
    await notifyOwner(lead, config, notifier, opciones);
  }
}

/** Unidades o menos a partir de las cuales se avisa que un producto se acaba, si el rubro no declaró `catalogo.stockMinimo` (T-22.2). */
const DEFAULT_STOCK_MINIMO = 3;

/**
 * Qué productos quedaron en o bajo el umbral tras esta venta — una sola vez
 * por producto por día (`markLowStockAlert` es quien lo garantiza, atómico en
 * la base). Sin esto, varias ventas seguidas del mismo producto bajo
 * mandarían una alerta cada una y el dueño terminaría silenciando el bot.
 */
async function alertasDeStockBajo(
  inventory: InventoryRepository,
  negocio: string,
  config: BusinessConfig,
  restante: { serviceId: string; stock: number }[] | undefined,
): Promise<string[]> {
  if (!restante?.length) return [];
  const umbral = config.catalogo?.stockMinimo ?? DEFAULT_STOCK_MINIMO;
  const alertas: string[] = [];
  for (const item of restante) {
    // T-179: el aviso es por producto. Por talla casi siempre quedan pocas
    // unidades y avisaría en cada venta; la dueña dejaría de leerlos.
    if (esClaveDeOpcion(item.serviceId)) continue;
    if (item.stock > umbral) continue;
    const corresponde = await inventory.markLowStockAlert(negocio, item.serviceId);
    if (!corresponde) continue; // ya se avisó hoy de este producto
    const nombre = config.services.find((s) => s.id === item.serviceId)?.name ?? item.serviceId;
    alertas.push(`⚠️ Quedan ${item.stock} unidades de ${nombre}.`);
  }
  return alertas;
}

/** Resultado de procesar la respuesta de la dueña a un aviso de pedido (T-21/PR5). */
export interface OwnerApprovalResult {
  /** Mensaje de vuelta a la dueña (acuse de qué se hizo con su respuesta). */
  ownerReply: OutgoingMessage;
  /** Mensaje al CLIENTE con el resultado. Ausente si no había nada pendiente o no se entendió la respuesta de la dueña. */
  customerReply?: OutgoingMessage;
}

/**
 * Procesa la respuesta de la dueña a un pedido pendiente de aprobación
 * (T-21/PR5). El webhook la llama en vez de `handleIncoming` cuando reconoce
 * que el remitente es `config.notifyPhoneNumber` — nunca se mezcla con el
 * funnel de cliente.
 *
 * T-31: la respuesta se aplica a UN pedido identificado, nunca "al más
 * viejo". El orden de confianza es: botón del aviso (lleva el id) > número
 * escrito ("SÍ 12") > "SÍ" suelto, que solo vale si hay exactamente un pedido
 * esperando. Con varios, no se aprueba nada y se le muestra la lista: aprobar
 * el pedido equivocado es justo lo que aprovecha un comprobante falso.
 */
export async function handleOwnerApproval(
  message: IncomingMessage,
  config: BusinessConfig,
  repo: LeadRepository,
  now: Date = new Date(),
  /** T-30: sin esto, se decide solo sobre los leads (y únicamente si hay uno pendiente). */
  pedidos?: PedidoRepository,
  /** UUID del negocio en Supabase, o su slug — la misma clave con la que se crearon los pedidos. */
  negocio?: string,
  /** T-31: para registrar la decisión en el comprobante del pedido. */
  comprobantes?: ComprobanteRepository,
  /** T-32: para devolver el stock de un pedido rechazado o vencido. */
  inventory?: InventoryRepository,
): Promise<OwnerApprovalResult> {
  const respuesta = interpretarDecisionDueña(message.text, message.botonId);
  if (!respuesta) {
    return {
      ownerReply: {
        to: message.from,
        text: "No le entendí — toque Aprobar o Rechazar en el aviso, o responda SÍ o NO con el número del pedido (ej: SÍ 12) 🙏",
      },
    };
  }
  const reply = (text: string): OwnerApprovalResult => ({ ownerReply: { to: message.from, text } });
  const negocioKey = negocio ?? config.slug;
  const referencia = respuesta.numero !== undefined ? `#${respuesta.numero}` : "ese pedido";

  // 1. ¿De qué pedido habla?
  let pedido: Pedido | null = null;
  if (pedidos) {
    try {
      if (respuesta.pedidoId) {
        pedido = await pedidos.obtener(respuesta.pedidoId);
      } else if (respuesta.numero !== undefined) {
        pedido = await pedidos.porNumero(negocioKey, respuesta.numero);
      } else {
        // T-32: los que vencieron sin pago no cuentan como pendientes — se
        // cierran acá mismo, así un "SÍ" no queda bloqueado por un pedido
        // que el cliente abandonó ayer.
        const pendientes: Pedido[] = [];
        for (const p of await pedidos.pendientesDeDecision(negocioKey)) {
          if (!pagoVencido(p.estado, p.creadoEn, now)) {
            pendientes.push(p);
            continue;
          }
          await vencerPedido(pedidos, inventory, p, negocioKey, config.services);
          const leadVencido = await repo.getById(p.leadId);
          if (leadVencido?.stage === "esperando_aprobacion") await repo.save(soltarPedidoDelLead(leadVencido));
        }
        if (pendientes.length > 1) {
          const lista = pendientes
            .map((p) => `#${p.numero} ${p.cliente ?? p.contacto} · ${formatPrice(config, p.total)}`)
            .join("\n");
          return reply(
            `Tiene ${pendientes.length} pedidos esperando:\n${lista}\n\nResponda SÍ o NO con el número (ej: SÍ ${pendientes[0].numero}), así no apruebo el equivocado.`,
          );
        }
        pedido = pendientes[0] ?? null;
      }
    } catch (err) {
      console.error("[Pedidos] no se pudieron consultar los pedidos, se decide sobre los leads:", err);
    }
  }

  if (respuesta.pedidoId || respuesta.numero !== undefined) {
    if (!pedido || pedido.negocio !== negocioKey) {
      return reply(`No encontré el pedido ${referencia}. Revise el número en el aviso.`);
    }
    if (!pedidoPendienteDeDecision(pedido.estado)) {
      return reply(`El pedido #${pedido.numero} ya estaba ${pedido.estado === "rechazado" ? "rechazado" : "resuelto"}; no cambié nada.`);
    }
  }

  // 2. El lead del pedido (o, sin pedidos, el único lead esperando).
  let lead: Lead | null = null;
  if (pedido) {
    lead = await repo.getById(pedido.leadId);
  } else {
    // Sin pedido registrado (anterior a T-30, o su creación falló): mismo
    // criterio que con pedidos — solo se decide si hay UN lead esperando.
    const pendientes = (await repo.list(config.slug)).filter((l) => l.stage === "esperando_aprobacion");
    if (pendientes.length === 0) {
      return reply("No hay ningún pedido pendiente de aprobación ahora mismo.");
    }
    if (pendientes.length > 1) {
      return reply(
        `Hay ${pendientes.length} pedidos esperando y no puedo saber a cuál responde. Responda con el número del pedido que figura en el aviso (ej: SÍ 12).`,
      );
    }
    lead = pendientes[0] ?? null;
  }
  if (respuesta.decision === "resto") {
    return pedirElResto(message, config, lead, pedido, pedidos);
  }

  // T-64: un cliente puede tener un pedido viejo sin decidir y uno nuevo en
  // curso (en la prueba real: #4 con comprobante reciclado y #5 recién
  // pagado). Decidir sobre el viejo NO puede tocar el estado de la
  // conversación, que ya es del nuevo: antes, rechazar el #4 dejaba al lead
  // en "inicio" y aprobar el #5 fallaba con "ya no está esperando".
  if (pedido && lead) {
    const actual = pedidos ? await pedidos.abiertoDeLead(lead.id).catch(() => null) : null;
    const esElDeLaConversacion = lead.stage === "esperando_aprobacion" && (!actual || actual.id === pedido.id);
    if (!esElDeLaConversacion) {
      return decidirSoloElPedido(message, config, lead, pedido, respuesta.decision, pedidos, comprobantes, inventory, negocioKey);
    }
  }
  if (!lead || lead.stage !== "esperando_aprobacion") {
    return reply(
      pedido
        ? `El pedido #${pedido.numero} ya no está esperando aprobación; no cambié nada.`
        : "No hay ningún pedido pendiente de aprobación ahora mismo.",
    );
  }

  // 3. Aplicar la decisión al lead, al pedido y al comprobante.
  // T-166: la moneda del pedido es la que pagó el cliente (sale del comprobante).
  const enMonedaDecision = configDePago(config, pedido?.moneda ?? lead.monedaPago);
  const resumen = resumenCarrito(lead.items ?? [], enMonedaDecision.services, enMonedaDecision, lead.entrega);
  const nombreVars = { nombre: lead.name ?? "" };
  const etiqueta = etiquetaPedido(lead, pedido ?? undefined);

  if (respuesta.decision === "aceptado") {
    lead.state = transition(lead.state, "pagado");
    lead.stage = "datos_completos";
    lead.confirmedAt = now.toISOString();
    // T-154: si el negocio pide datos después del pago (perfil, código…), la
    // primera pregunta va al final de este mensaje y las respuestas las toma
    // `handleIncoming` antes de la IA.
    const preguntaPostPago = iniciarDatosPostPago(lead, config, pedido?.numero, now);
    await repo.save(lead);
    const codigo = await cerrarDecisionDelPedido(pedidos, comprobantes, pedido, "aprobado");
    return {
      ownerReply: {
        to: message.from,
        text: `Listo, confirmado el ${etiqueta} ✅${codigo ? `\nCódigo de retiro: ${codigo} — entréguelo solo contra este código.` : ""}`,
      },
      customerReply: {
        to: lead.contact,
        text: [
          pedido ? `Pedido #${pedido.numero}` : null,
          resumen,
          render(config.messages.pedidoConfirmado ?? DEFAULT_PEDIDO_CONFIRMADO, nombreVars),
          lineaCodigoRetiro(pedido, codigo),
          preguntaPostPago,
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    };
  }

  // T-32: las unidades reservadas vuelven al stock. Con pedido registrado lo
  // dice su marca; sin él (anterior a T-30), se reservaron salvo con Wompi.
  const devolver = pedido
    ? (pedido.stockReservado ? pedido.items : undefined)
    : (config.pagos?.wompi?.enabled ? undefined : lead.items);
  await devolverStock(inventory, negocioKey, devolver, config.services);

  // Rechazado: mismo criterio que "reiniciar" — se limpia lo de ESTE pedido,
  // no toda la identidad del lead (mismo `id`/`contact`).
  lead.state = transition(lead.state, "perdido");
  lead.stage = "inicio";
  lead.serviceId = undefined;
  lead.items = undefined;
  lead.entrega = undefined;
  lead.direccion = undefined;
  if (lead.monedaPago) lead.monedaPago = null; // T-164
  await repo.save(lead);
  await cerrarDecisionDelPedido(pedidos, comprobantes, pedido, "rechazado");
  return respuestasRechazo(message, config, pedido, lead.contact, etiqueta, nombreVars, pedidos);
}

/**
 * T-66: los mensajes de un rechazo. Si el cliente mandó comprobantes, los
 * dos tienen que hablar de esa plata: antes el cliente recibía un "no
 * pudimos confirmar tu pedido" sin saber qué pasaba con lo que transfirió, y
 * a la dueña nada le recordaba que tenía que devolverlo. El bot no puede
 * saber si la plata llegó de verdad (la cuenta puede ser otra, el pantallazo
 * puede ser falso): por eso a la dueña le dice "si te llegó", y al cliente
 * "si la transferencia salió de tu cuenta".
 *
 * T-67: en vez de "escribinos y coordinamos", se le pide la cuenta en el
 * mismo mensaje y el pedido queda marcado para anotarla cuando responda.
 */
async function respuestasRechazo(
  message: IncomingMessage,
  config: BusinessConfig,
  pedido: Pedido | null,
  contacto: string,
  etiqueta: string,
  nombreVars: { nombre: string },
  pedidos: PedidoRepository | undefined,
): Promise<OwnerApprovalResult> {
  const pagado = pedido?.montoPagado ?? 0;
  const montoTexto = formatPrice(config, pagado);
  const base = render(config.messages.pedidoRechazado ?? DEFAULT_PEDIDO_RECHAZADO, nombreVars);

  // Si no se pudo marcar, no se pide la cuenta: la respuesta del cliente no
  // tendría dónde anotarse y quedaría como un mensaje suelto al agente.
  let pidiendoCuenta = false;
  if (pagado > 0 && pedido && pedidos) {
    try {
      await pedidos.pedirCuentaDevolucion(pedido.id);
      pidiendoCuenta = true;
    } catch (err) {
      console.error(`[Pedidos] no se pudo marcar la devolución del pedido #${pedido.numero} (falta la migración 0025?):`, err);
    }
  }

  const devolucionCliente =
    pagado <= 0
      ? null
      : [
          pagado < pedido!.total
            ? `El comprobante que nos envió es por ${montoTexto} y el pedido era de ${formatPrice(config, pedido!.total)}.`
            : null,
          pidiendoCuenta
            ? mensajePedirCuenta(montoTexto)
            : "Si ya transfirió, escríbanos y coordinamos la devolución 🙏",
        ]
          .filter(Boolean)
          .join(" ");
  const recordatorioDueña =
    pagado <= 0
      ? null
      : pidiendoCuenta
        ? `💸 Si le llegaron los ${montoTexto}, hay que devolvérselos. Le pedí la cuenta al cliente: la verá en el panel → Pedidos → Devoluciones.`
        : `💸 Si le llegaron los ${montoTexto}, recuerde devolvérselos.`;
  return {
    ownerReply: {
      to: message.from,
      text: [`Marcado como rechazado el ${etiqueta}.`, recordatorioDueña].filter(Boolean).join("\n"),
    },
    customerReply: {
      to: contacto,
      text: conNumero(pedido, [base, devolucionCliente].filter(Boolean).join("\n\n")),
    },
  };
}

/**
 * T-67: anota la cuenta que mandó el cliente, le confirma que la recibió y
 * se la pasa a la dueña. `null` si no había ninguna devolución esperando
 * cuenta (el mensaje sigue su camino normal).
 */
async function anotarCuentaDevolucion(
  message: IncomingMessage,
  config: BusinessConfig,
  lead: Lead,
  pedidos: PedidoRepository,
  notifier: OwnerNotifier | undefined,
  sessionRepo: SessionRepository | undefined,
  now: Date,
): Promise<HandleResult | null> {
  let pedido: Pedido | null;
  try {
    pedido = await pedidos.esperandoCuentaDeLead(lead.id);
  } catch (err) {
    console.error("[Pedidos] no se pudo buscar una devolución pendiente:", err);
    return null;
  }
  if (!pedido) return null;

  const cuenta = message.text.trim();
  try {
    await pedidos.guardarCuentaDevolucion(pedido.id, cuenta);
  } catch (err) {
    console.error(`[Pedidos] no se pudo guardar la cuenta de devolución del pedido #${pedido.numero}:`, err);
    return null;
  }
  const montoTexto = formatPrice(config, pedido.montoPagado ?? 0);
  if (notifier && config.notifyPhoneNumber) {
    try {
      await notifier.send(
        avisoDuena(config, avisoCuentaParaDueña(pedido, montoTexto, cuenta), lead, `mandó la cuenta para devolverle el pago del pedido #${pedido.numero}`)!,
      );
    } catch (err) {
      // El panel la muestra igual: la dueña no pierde la cuenta, solo el aviso.
      console.error("[Notify] no se pudo avisar la cuenta de devolución:", err);
    }
  }
  const texto = mensajeCuentaRecibida(pedido.numero, montoTexto);
  if (sessionRepo) {
    const session = await getOrCreateSession(sessionRepo, message, false);
    session.history.push({ role: "user", text: message.text, timestamp: message.timestamp });
    session.history.push({ role: "assistant", text: texto, timestamp: now.toISOString() });
    await sessionRepo.save(session);
  }
  return { messages: [{ to: message.from, text: texto }], modo: "guiado" };
}

/**
 * T-66: el cliente pagó de menos y la dueña le pide lo que falta. El pedido
 * vuelve a "esperando_pago" y la conversación queda donde estaba (esperando
 * comprobante), así la próxima foto del cliente entra como el pago del resto
 * y se suma a lo anterior.
 *
 * Solo para el pedido de la conversación en curso: si el cliente ya empezó
 * otro, su próxima foto se tomaría como pago del pedido nuevo.
 */
async function pedirElResto(
  message: IncomingMessage,
  config: BusinessConfig,
  lead: Lead | null,
  pedido: Pedido | null,
  pedidos: PedidoRepository | undefined,
): Promise<OwnerApprovalResult> {
  const reply = (text: string): OwnerApprovalResult => ({ ownerReply: { to: message.from, text } });
  if (!pedido || !pedidos) {
    return reply("Para pedir el resto necesito el número del pedido (ej: RESTO 12).");
  }
  if (pedido.estado !== "por_verificar") {
    return reply(`El pedido #${pedido.numero} ya está esperando que el cliente pague; no cambié nada.`);
  }
  const pagado = pedido.montoPagado ?? 0;
  const faltante = pedido.total - pagado;
  if (pagado <= 0 || faltante <= 0) {
    return reply(
      `En el pedido #${pedido.numero} no veo un pago parcial que completar. Revise el comprobante y toque Aprobar o Rechazar.`,
    );
  }
  const actual = lead ? await pedidos.abiertoDeLead(lead.id).catch(() => null) : null;
  if (!lead || lead.stage !== "esperando_aprobacion" || actual?.id !== pedido.id) {
    return reply(
      `El cliente del pedido #${pedido.numero} ya está con otro pedido, así que no le puedo pedir el resto por aquí. Apruébelo o recházelo.`,
    );
  }
  try {
    await pedidos.actualizarEstado(pedido.id, transicionarPedido(pedido.estado, "esperando_pago"));
  } catch (err) {
    console.error(`[Pedidos] no se pudo devolver el pedido #${pedido.numero} a esperar el pago:`, err);
    return reply(`No pude actualizar el pedido #${pedido.numero}. Pruebe de nuevo en un momento.`);
  }
  const cliente = pedido.cliente ?? lead.name ?? pedido.contacto;
  return {
    ownerReply: {
      to: message.from,
      text: `Listo, le pedí a ${cliente} los ${formatPrice(config, faltante)} que faltan del pedido #${pedido.numero}. Cuando mande el comprobante le aviso.`,
    },
    customerReply: {
      to: lead.contact,
      text: `Pedido #${pedido.numero}: recibimos ${formatPrice(config, pagado)} y el total es ${formatPrice(config, pedido.total)}. Le faltan ${formatPrice(config, faltante)} — envíenos el comprobante del resto y seguimos con su pedido 🙏`,
    },
  };
}

/**
 * T-64: el cliente tiene que saber de QUÉ pedido se le habla. Sin el número,
 * un rechazo de un pedido viejo parecía el rechazo del que acababa de pagar.
 */
function conNumero(pedido: Pedido | null, texto: string): string {
  return pedido ? `Pedido #${pedido.numero}: ${texto}` : texto;
}

/**
 * T-64: decide sobre un pedido que ya no es el de la conversación en curso
 * (el cliente hizo otro después). Se mueven el pedido, su comprobante y el
 * stock, pero el lead queda como está: su estado es del pedido nuevo.
 */
async function decidirSoloElPedido(
  message: IncomingMessage,
  config: BusinessConfig,
  lead: Lead,
  pedido: Pedido,
  decision: "aceptado" | "rechazado",
  pedidos: PedidoRepository | undefined,
  comprobantes: ComprobanteRepository | undefined,
  inventory: InventoryRepository | undefined,
  negocioKey: string,
): Promise<OwnerApprovalResult> {
  const nombreVars = { nombre: lead.name ?? pedido.cliente ?? "" };
  const etiqueta = `pedido #${pedido.numero} de ${pedido.cliente ?? lead.name ?? pedido.contacto}`;
  if (decision === "aceptado") {
    const codigo = await cerrarDecisionDelPedido(pedidos, comprobantes, pedido, "aprobado");
    const enMonedaPedido = configDePago(config, pedido.moneda);
    const resumen = resumenCarrito(
      pedido.items.map((i) => ({ serviceId: i.serviceId, cantidad: i.cantidad })),
      enMonedaPedido.services,
      enMonedaPedido,
      pedido.modalidad,
    );
    return {
      ownerReply: {
        to: message.from,
        text: `Listo, confirmado el ${etiqueta} ✅${codigo ? `\nCódigo de retiro: ${codigo} — entréguelo solo contra este código.` : ""}`,
      },
      customerReply: {
        to: pedido.contacto,
        text: [
          `Pedido #${pedido.numero}`,
          resumen,
          render(config.messages.pedidoConfirmado ?? DEFAULT_PEDIDO_CONFIRMADO, nombreVars),
          lineaCodigoRetiro(pedido, codigo),
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    };
  }
  await devolverStock(inventory, negocioKey, pedido.stockReservado ? pedido.items : undefined, config.services);
  await cerrarDecisionDelPedido(pedidos, comprobantes, pedido, "rechazado");
  return respuestasRechazo(message, config, pedido, pedido.contacto, etiqueta, nombreVars, pedidos);
}

/**
 * T-31: registra la decisión de la dueña en el pedido y en su comprobante.
 * Best-effort, mismo criterio que `moverPedidoDelLead`: el cliente ya quedó
 * avisado por el lead, un fallo acá solo deja el registro atrasado.
 */
async function cerrarDecisionDelPedido(
  pedidos: PedidoRepository | undefined,
  comprobantes: ComprobanteRepository | undefined,
  pedido: Pedido | null,
  hacia: "aprobado" | "rechazado",
): Promise<string | undefined> {
  if (!pedidos || !pedido) return undefined;
  try {
    await pedidos.actualizarEstado(pedido.id, transicionarPedido(pedido.estado, hacia));
    if (pedido.comprobanteId && comprobantes) {
      await comprobantes.actualizarEstado(pedido.comprobanteId, hacia);
    }
    // T-37: el código nace recién con la aprobación — nunca antes. Si no se
    // pudo guardar, no se le da al cliente: un código que el panel no conoce
    // no serviría para entregar.
    if (hacia === "aprobado") {
      const codigo = generarCodigoRetiro();
      await pedidos.asignarCodigoRetiro(pedido.id, codigo);
      return codigo;
    }
  } catch (err) {
    console.error(`[Pedidos] no se pudo registrar el pedido #${pedido.numero} como "${hacia}":`, err);
  }
  return undefined;
}

/** T-37: la línea del código de retiro para el cliente, o `null` si no hay código. */
function lineaCodigoRetiro(pedido: Pedido | null, codigo: string | undefined): string | null {
  return pedido && codigo ? mensajeCodigoRetiro(pedido.numero, codigo, pedido.modalidad) : null;
}

/** Resultado de procesar un evento de Wompi ya verificado (T-24.5). */
export interface WompiWebhookResult {
  /** Ausente si el evento no requería avisarle nada al cliente (p. ej. PENDING, o ya estaba confirmado). */
  customerMessage?: OutgoingMessage;
  /**
   * T-34: aviso a la dueña. Con Wompi no hay aprobación manual, así que sin
   * este aviso nadie en el negocio se enteraba de que había un pedido pagado
   * para preparar. También la alerta cuando algo del pago no cuadra.
   */
  ownerMessage?: OutgoingMessage;
}

/**
 * Procesa un evento de Wompi YA VERIFICADO (la firma se valida en el
 * webhook, antes de llegar acá — ver `verifyWompiSignature`). Reusa
 * `decidirAccionWompi` (puro) para la decisión y es la ÚNICA función que
 * toca stock/lead para este camino — nunca se llama dos veces para el mismo
 * pago gracias a la idempotencia de `decidirAccionWompi` (un lead ya
 * confirmado no vuelve a tocarse).
 *
 * Con `APPROVED`, el bot confirma y descuenta stock SIN intervención de la
 * dueña (§4 del plan: es el único camino donde eso está permitido, porque la
 * certeza acá es criptográfica, no un OCR). Si el stock ya no alcanza para
 * cuando llega el webhook (se vendió mientras tanto), no se confirma el
 * pedido — se avisa al cliente para resolverlo a mano, nunca en silencio.
 *
 * T-34: la firma garantiza que Wompi cobró, no QUÉ se cobró. Por eso el
 * monto se compara contra el pedido: un link viejo de un carrito más barato
 * no puede confirmar uno más caro. Y un pago que llega para un pedido ya
 * rechazado o vencido no lo revive: se le avisa a la dueña para devolverlo.
 */
export async function handleWompiWebhookEvent(
  lead: Lead,
  config: BusinessConfig,
  estado: EstadoWompi,
  repo: LeadRepository,
  inventory: InventoryRepository | undefined,
  negocioParaStock: string | undefined,
  now: Date = new Date(),
  /** T-30: sin esto, el pedido no cambia de estado (solo el lead, como antes). */
  pedidos?: PedidoRepository,
  opciones: {
    /** T-34: el pedido de la referencia, si el link se armó con su id. */
    pedido?: Pedido | null;
    /** T-34: `amount_in_cents` del evento, para compararlo con el pedido. */
    montoEnCentavos?: number;
  } = {},
): Promise<WompiWebhookResult> {
  let pedido = opciones.pedido ?? null;
  if (!pedido && pedidos) {
    try {
      pedido = await pedidos.abiertoDeLead(lead.id);
    } catch (err) {
      console.error("[Pedidos] no se pudo buscar el pedido del pago de Wompi:", err);
    }
  }
  // T-212: con plantilla de aviso, para que llegue aunque la dueña no haya escrito hoy.
  const avisoDueña = (text: string, motivo: string): AvisoDuena | undefined => avisoDuena(config, text, lead, motivo);
  const etiqueta = etiquetaPedido(lead, pedido ?? undefined);

  if (pedido && !pedidoPendienteDeDecision(pedido.estado)) {
    if (estado === "APPROVED" && (pedido.estado === "rechazado" || pedido.estado === "vencido")) {
      return {
        ownerMessage: avisoDueña(
          `⚠️ ${config.name}: Wompi aprobó un pago del ${etiqueta}, que ya estaba ${pedido.estado}. ` +
            "No lo reactivé: revíselo en su panel de Wompi y devuelva la plata o contacte al cliente.",
          `Wompi aprobó un pago del ${etiqueta}, que ya estaba ${pedido.estado}: revíselo y devuelva la plata`,
        ),
      };
    }
    return {}; // ya resuelto: un evento repetido no hace nada
  }

  const yaConfirmado = lead.stage === "datos_completos";
  const decision = decidirAccionWompi(estado, yaConfirmado);

  if (decision.accion === "ninguna") return {};

  if (decision.accion === "rechazar") {
    // Vuelve al carrito (no a "inicio"): a diferencia del rechazo de la
    // dueña, acá el cliente no hizo nada mal — el pago falló del lado de la
    // pasarela, tiene sentido dejarlo reintentar sin perder lo que tenía.
    lead.state = transition(lead.state, "perdido");
    lead.stage = "carrito_abierto";
    await repo.save(lead);
    // El carrito sigue vivo para reintentar, pero ESTE pedido murió: si el
    // cliente vuelve a confirmar, nace un pedido nuevo con su propio número.
    await cerrarDecisionDelPedido(pedidos, undefined, pedido, "rechazado");
    return {
      customerMessage: {
        to: lead.contact,
        text: "Su pago no se pudo procesar. Si quiere, lo intentamos de nuevo o vemos otra forma de pago 🙏",
      },
    };
  }

  // "confirmar" (estado APPROVED verificado).
  const itemsPedido = pedido?.items ?? lead.items ?? [];
  const esperadoCentavos = Math.round(
    (pedido?.total ?? totalPedido(lead.items ?? [], config.services, config, lead.entrega)) * 100,
  );
  if (opciones.montoEnCentavos !== undefined && opciones.montoEnCentavos !== esperadoCentavos) {
    return {
      customerMessage: {
        to: lead.contact,
        text: "Recibimos un pago por un monto distinto al de su pedido. Lo contactamos para resolverlo 🙏",
      },
      ownerMessage: avisoDueña(
        `⚠️ ${config.name}: Wompi aprobó ${formatPrice(config, opciones.montoEnCentavos / 100)} por el ${etiqueta}, ` +
          `que es de ${formatPrice(config, esperadoCentavos / 100)}. No lo confirmé: revíselo antes de prepararlo.`,
        `Wompi aprobó un monto distinto al del ${etiqueta}: revíselo antes de prepararlo`,
      ),
    };
  }

  if (inventory && itemsPedido.length > 0) {
    const resultado = await inventory.decrementCart(
      negocioParaStock ?? config.slug,
      lineasDeStock(itemsPedido, config.services),
    );
    if (!resultado.ok) {
      const nombres = nombresDeFaltantes(resultado.faltantes ?? [], config.services).join(", ");
      // No se confirma el lead: el pago YA se cobró pero no hay cómo
      // cumplirlo — queda tal cual para que la dueña lo resuelva a mano
      // (reembolso/reposición), nunca silencioso.
      return {
        customerMessage: {
          to: lead.contact,
          text: `Recibimos su pago, pero justo se nos acabó el stock de: ${nombres}. Lo contactamos para resolverlo 🙏`,
        },
        ownerMessage: avisoDueña(
          `⚠️ ${config.name}: el ${etiqueta} se pagó con Wompi, pero no hay stock de: ${nombres}. ` +
            "Contacte al cliente para reponer o devolver la plata.",
          `el ${etiqueta} se pagó con Wompi pero no hay stock de: ${nombres}`,
        ),
      };
    }
  }

  lead.state = transition(lead.state, "pagado");
  lead.stage = "datos_completos";
  lead.confirmedAt = now.toISOString();
  await repo.save(lead);
  const codigo = await cerrarDecisionDelPedido(pedidos, undefined, pedido, "aprobado");

  const resumen = resumenCarrito(lead.items ?? [], config.services, config, lead.entrega);
  return {
    customerMessage: {
      to: lead.contact,
      text: [resumen, "¡Listo! Su pago quedó confirmado ✅", lineaCodigoRetiro(pedido, codigo)]
        .filter(Boolean)
        .join("\n\n"),
    },
    ownerMessage: avisoDueña(
      [
        `🔔 ${config.name}: ${etiqueta} pagado con Wompi ✅`,
        resumen,
        codigo ? `Código de retiro: ${codigo} — entréguelo solo contra este código.` : null,
        "Ya puede prepararlo.",
      ]
        .filter(Boolean)
        .join("\n"),
      `el ${etiqueta} se pagó con Wompi y ya puede prepararlo${codigo ? ` (código de retiro: ${codigo})` : ""}`,
    ),
  };
}
