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
import { quitarTratamientoAdivinado } from "@/core/ai/trato";
import { buscarProductos, recortarDescripcion, UMBRAL_CATALOGO_GRANDE } from "@/core/catalogo/buscar";
import { foldAccents } from "@/core/engine/text-normalize";
import { preguntaQueVenden } from "@/core/engine/catalogo-pdf";
import { categoriasNombradas, lineaCategorias, listaDeProductos, MAX_EN_LISTA, resumenDelCatalogo } from "@/core/catalogo/lista";
import {
  detallesDe,
  leerDetalles,
  opcionesNoDichas,
  preguntaDetalles,
  respuestaDetalleInvalido,
} from "@/core/engine/detalles";
import { modoDelItem } from "@/core/engine/modo-item";
import { preciosMayorDe } from "@/core/engine/precios-mayor";
import {
  agregarAlCarrito,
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
import { opcionesAgotadas } from "@/core/catalogo/stock-opcion";
import {
  configDePago,
  leerMonedaElegida,
  monedasDePago,
  resumenDelPedido,
  textoTotales,
  totalesPorMoneda,
} from "@/core/engine/moneda-pago";
import { totalPedido } from "@/core/engine/flows/pedido";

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
          enCarrito: lead.items?.map((i) => i.serviceId),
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
      variantes: s.variantes,
      // T-123: ya resueltos (incluye `variantes` viejas como un solo detalle).
      ...(detallesDe(s).length > 0 && { detalles: detallesDe(s) }),
      ...(preciosMayorDe(s, config).length > 0 && { preciosMayor: preciosMayorDe(s, config) }),
      ...(otrosPreciosDe(s, config).length > 0 && { otrosPrecios: otrosPreciosDe(s, config) }),
      ...(opcionesAgotadas(s).length > 0 && { agotadas: opcionesAgotadas(s) }),
    })),
    ...(busqueda && {
      catalogoParcial: {
        total: disponibles.length,
        categorias: busqueda.categorias,
        sinResultados: busqueda.sinResultados,
      },
    }),
    horarios: config.horarios,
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

/** T-48: lo próximo que falta para poder cerrar el pedido, en el orden del motor guiado. */
function preguntaQueFaltaPedido(lead: Lead, config: BusinessConfig): string {
  if (!(lead.items?.length ?? 0)) return "¿Qué le gustaría pedir y cuántas unidades?";
  const sinVariante = faltaVariante(lead.items ?? [], config.services);
  if (sinVariante) return preguntaVariante(sinVariante.service);
  if (config.pedidos?.enabled && !lead.entrega) return config.pedidos.pregunta;
  if (esDomicilio(lead.entrega) && !lead.direccion) return ASK_DIRECCION;
  return render(config.messages.askName, { nombre: "", servicio: "" });
}

/**
 * T-104: "¿En qué talla quiere el Jean clásico Ref 102? Tenemos: 28, 30, 32."
 * Lo arma el motor con las opciones reales: la IA no puede ofrecer una talla
 * que el negocio no tiene.
 */
function preguntaVariante(service: Service): string {
  // T-123: con varios detalles pregunta todos juntos (ver `detalles.ts`).
  return preguntaDetalles(service, nombreItem(service));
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
 * T-54: el producto que se vende y que el cliente nombró por su nombre o una
 * palabra clave. A diferencia de `matchService`, no acepta un número suelto
 * como selección del menú: acá no hay un menú numerado pendiente.
 */
function productoNombrado(texto: string, config: BusinessConfig) {
  const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const t = sinTildes(texto);
  return availableServices(config.services).find(
    (s) =>
      modoDelItem(s, config.catalogo) === "pedido" &&
      (t.includes(sinTildes(s.name)) ||
        (s.keywords ?? []).some((k) => k.length >= 4 && t.includes(sinTildes(k))) ||
        // T-104: "mándeme la 102" / "ref 102". La referencia va como palabra
        // completa: "102" no debe calzar dentro de "1020" ni de un teléfono.
        (!!s.referencia && new RegExp(`(^|[^\\w])${escaparRegex(sinTildes(s.referencia))}([^\\w]|$)`).test(t))),
  );
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

  const input = buildAgentInput(lead, config, persona, history, message.text, now);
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
  const acciones = [...aiResult.acciones].sort(
    (a, b) => (ORDEN_ACCIONES[a.tipo] ?? 0) - (ORDEN_ACCIONES[b.tipo] ?? 0),
  );

  let sawOffTopic = false;
  // T-104: producto al que la IA le quiso anotar una opción que no existe.
  let varianteRechazada: { servicio: Service; texto: string } | undefined;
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
        break; // T-152: solo cambia el texto; se arma al final, con la respuesta ya decidida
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

  // T-51: "dame una bandeja paisa" llegaba como `elegir_servicio` sin
  // `guardar_cantidad`, el carrito quedaba vacío y el pedido nunca se podía
  // cerrar. Un producto que se vende y que el cliente eligió entra al carrito
  // con la cantidad que dijo, o 1: el resumen se la muestra antes de confirmar.
  for (const accion of acciones) {
    if (accion.tipo !== "elegir_servicio") continue;
    const servicio = availableServices(config.services).find((s) => s.id === accion.servicioId);
    if (!servicio || modoDelItem(servicio, config.catalogo) !== "pedido") continue;
    const yaEnCarrito = lead.items?.some((i) => i.serviceId === servicio.id);
    const conCantidad = acciones.some((a) => a.tipo === "guardar_cantidad" && a.servicioId === servicio.id);
    if (!yaEnCarrito && !conCantidad) {
      lead.items = agregarAlCarrito(lead.items, servicio.id, cantidadPegadaAlProducto(message.text, servicio.name) ?? 1);
      if (lead.state === "nuevo") lead.state = "interesado";
    }
  }

  // T-54: el cliente nombró un producto que se vende ("dame una bandeja
  // paisa") y la IA no declaró nada del carrito: se anota igual. Sin esto el
  // carrito quedaba vacío y el pedido nunca se podía cerrar. Una pregunta
  // ("¿la bandeja trae aguacate?") no cuenta como pedido.
  const tocoElCarrito = acciones.some(
    (a) => a.tipo === "elegir_servicio" || a.tipo === "guardar_cantidad" || a.tipo === "quitar_producto",
  );
  if (!tocoElCarrito && !message.text.includes("?")) {
    const nombrado = productoNombrado(message.text, config);
    if (nombrado && !lead.items?.some((i) => i.serviceId === nombrado.id)) {
      lead.items = agregarAlCarrito(lead.items, nombrado.id, cantidadPegadaAlProducto(message.text, nombrado.name) ?? 1);
      lead.serviceId ??= nombrado.id;
      if (lead.state === "nuevo") lead.state = "interesado";
    }
  }

  // T-105: los cambios a un producto ("sin arroz") se anotan al final, con
  // el carrito ya armado: en "un bistec sin salsa" la IA puede mandar la nota
  // antes que la cantidad, o el producto entra recién por la red de T-54.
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

  const declaroConfirmar = aiResult.acciones.some((a) => a.tipo === "confirmar");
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
    ? pedidoCompleto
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
    preguntarFaltante = esPedido && confirmarPedido;
  }

  let respuestaFinal = aiResult.respuesta;
  let opciones: string[] | undefined;
  // T-98: además de las cuentas inventadas (T-51), se revisa que el texto no
  // prometa precios o descuentos que el negocio no tiene ni deje ver las
  // instrucciones. Es la defensa contra la inyección de prompt sobre lo
  // único que la IA manda directo al cliente: su texto.
  const revision = revisarRespuestaIA(aiResult.respuesta, config);
  if (!revision.ok) {
    console.error(`[Agent] respuesta de la IA descartada (${revision.motivos.join(", ")}); se manda una segura`);
  }
  if (inventaDatosDePago(aiResult.respuesta, config) || !revision.ok) {
    if (revision.ok) {
      console.error("[Agent] la IA escribió un número de cuenta que no está configurado; se descarta su respuesta");
    }
    respuestaFinal = mostrarResumen
      ? resumenParaConfirmar(lead, config)
      : esPedido && !listoParaConfirmar
        ? preguntaQueFaltaPedido(lead, config)
        : revision.ok
          ? "Los datos para pagar le llegan apenas confirme su pedido 🙌"
          : RESPUESTA_SEGURA;
    if (mostrarResumen) opciones = PEDIDO_CONFIRM_OPTIONS;
  } else if (varianteRechazada) {
    // T-104: la IA anotó una talla que no existe; su texto seguramente la da
    // por buena. Se reemplaza por las opciones reales.
    // T-123: con varios detalles, si dijo parte (la talla) se pide solo lo que falta.
    respuestaFinal = respuestaDetalleInvalido(
      varianteRechazada.servicio,
      varianteRechazada.texto,
      nombreItem(varianteRechazada.servicio),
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

  // T-152: si el texto que sale es el de la IA (ningún reemplazo de arriba),
  // las opciones que ofreció van como lista armada por el código. Si el
  // cliente pidió algo que no hay ("chaquetas"), en vez de una lista de
  // productos que no pidió van las categorías, salvo que la IA ya las haya
  // nombrado.
  // T-186: en la prueba, con el jean y la entrega ya anotados, la IA contestó
  // "¡Muy bien! Ya casi terminamos su pedido" y no preguntó nada: faltaba el
  // nombre y la conversación quedó colgada. Si el pedido está a medias y la
  // respuesta no le pregunta nada al cliente, se le suma la pregunta de lo
  // que falta (la arma el motor con los datos reales).
  if (
    respuestaFinal === aiResult.respuesta &&
    esPedido &&
    // Ya venía pidiendo (carrito de antes de este turno): está cerrando el
    // pedido. Si el producto entró recién, el cliente está preguntando por él.
    (existing?.items?.length ?? 0) > 0 &&
    (lead.items?.length ?? 0) > 0 &&
    !listoParaConfirmar &&
    lead.stage !== "datos_completos" &&
    lead.stage !== "esperando_aprobacion" &&
    !respuestaFinal.includes("?")
  ) {
    respuestaFinal = `${respuestaFinal}\n\n${preguntaQueFaltaPedido(lead, config)}`;
  }

  if (respuestaFinal === aiResult.respuesta) {
    const parcial = input.catalogoParcial;
    const disponiblesTodos = availableServices(config.services);
    // T-181: "¿qué venden?" con un catálogo grande: el resumen por categorías
    // reemplaza lo que haya dicho la IA (en la prueba, un saludo repetido y 5
    // skinny al azar). Va primero: "venden" no es un producto y no debe caer en "sin resultados".
    if (preguntaQueVenden(message.text) && disponiblesTodos.length > MAX_EN_LISTA) {
      respuestaFinal = resumenDelCatalogo(disponiblesTodos, config);
    } else if (
      parcial?.sinResultados &&
      !acciones.some((a) => a.tipo !== "fuera_de_contexto" && a.tipo !== "mostrar_productos") &&
      // T-185: con productos en el carrito el cliente está cerrando su pedido
      // ("Valero" como respuesta al nombre no es buscar algo que no hay).
      !(lead.items?.length)
    ) {
      // T-184: solo si la IA no entendió el mensaje como parte del pedido. En
      // la prueba, "Perdón, me equivoqué, quiero 3 de la talla 10" no encontró
      // productos por "perdón" y "equivoqué", y debajo de una respuesta
      // correcta salió "Lo que manejamos: Jeans>Skinny, …", que no venía al caso.
      const linea = lineaCategorias(parcial.categorias);
      if (linea && categoriasNombradas(respuestaFinal, parcial.categorias) < 2) {
        respuestaFinal = `${respuestaFinal}\n\n${linea}`;
      }
    } else {
      const disponibles = availableServices(config.services);
      const ids = [
        ...new Set(acciones.flatMap((a) => (a.tipo === "mostrar_productos" ? a.servicioIds : []))),
      ];
      const ofrecidos = ids
        .map((id) => disponibles.find((s) => s.id === id))
        .filter((s): s is Service => Boolean(s))
        .slice(0, MAX_EN_LISTA);
      // Con uno solo no hace falta lista: la IA ya lo nombró en su texto.
      if (ofrecidos.length >= 2) {
        respuestaFinal = `${respuestaFinal}\n\n${listaDeProductos(ofrecidos, config)}`;
      } else if (
        // T-174: "¿qué venden?" con un catálogo chico se contesta con TODO.
        // En una demo la IA nombró solo Netflix y el cliente tuvo que
        // preguntar "¿no tienen más cosas?" para enterarse de Disney.
        preguntaQueVenden(message.text) &&
        disponibles.length >= 2 &&
        disponibles.length <= MAX_EN_LISTA &&
        !disponibles.every((s) => nombraProducto(respuestaFinal, s.name))
      ) {
        respuestaFinal = `${INTRO_CATALOGO}\n\n${listaDeProductos(disponibles, config)}\n\n${CIERRE_CATALOGO}`;
      }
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

  // T-54: una línea por turno con lo que la IA declaró y lo que quedó
  // guardado. Sin esto, cuando el bot "no muestra el resumen" en una prueba
  // real solo se puede adivinar desde la captura del chat.
  console.log(
    `[Agent] acciones=${JSON.stringify(aiResult.acciones)} → stage=${lead.stage} ` +
      `nombre=${lead.name ?? "-"} carrito=${JSON.stringify(lead.items ?? [])} ` +
      `entrega=${lead.entrega ?? "-"} direccion=${lead.direccion ?? "-"}`,
  );

  const messages: OutgoingMessage[] = [
    {
      to: message.from,
      // T-115b: "don/doña Valero" → "Valero" (la IA no sabe el género).
      text: quitarTratamientoAdivinado(respuestaFinal),
      ...(opciones ? { options: opciones } : {}),
    },
  ];
  return { lead, messages };
}

const INTRO_CATALOGO = "¡Con gusto! Esto es lo que tenemos:";
const CIERRE_CATALOGO = "¿Cuál le gustaría?";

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

// T-181: vive en `engine/catalogo-pdf.ts` (también decide cuándo va el PDF); se re-exporta por los tests de T-174.
export { preguntaQueVenden };

/** ¿La respuesta nombra el producto? Por la primera palabra de su nombre ("Disney" de "Disney+"). */
function nombraProducto(respuesta: string, nombre: string): boolean {
  const clave = foldAccents(nombre).toLowerCase().match(/[a-z0-9]+/)?.[0];
  return clave ? foldAccents(respuesta).toLowerCase().includes(clave) : true;
}
