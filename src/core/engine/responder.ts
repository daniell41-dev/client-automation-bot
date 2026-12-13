/**
 * Responder: orquesta la conversación.
 *
 * Función pura: dado el lead actual (o `null` si es nuevo), el mensaje entrante
 * y la config del negocio, decide el nuevo estado del lead y los mensajes de
 * salida. No hace I/O: no guarda ni envía nada (de eso se encargan el
 * repositorio y el canal). Esto la hace 100% testeable.
 */

import { randomUUID } from "node:crypto";
import {
  mensajeDeCierre,
  pareceDatosDeCierre,
  recordatorioDatosCierre,
  RESPUESTA_CIERRE_RECIBIDO,
  RESPUESTA_CIERRE_RECIBIDO_TU,
  type DatosCierre,
} from "@/core/engine/cierre-tienda";
import type {
  BusinessConfig,
  ConversationStage,
  IncomingMessage,
  Lead,
  OutgoingMessage,
  Service,
} from "@/core/types";
import { render, type TemplateVars } from "@/core/engine/templating";
import type { DiagnosticoTurno } from "@/core/storage/turno-repository";
import {
  matchService,
  matchRule,
  matchEntrega,
  isGreeting,
  isAffirmative,
  isMenuRequest,
  isResetRequest,
  looksLikeDate,
  extraerFechaDeFrase,
  availableServices,
  normalizeDateText,
  parseCantidad,
  looksLikeDone,
} from "@/core/engine/intake";
import { transition } from "@/core/engine/lead-state";
import { limpiarDatosCapturados } from "@/core/engine/session-lifecycle";
import { modoDelItem } from "@/core/engine/modo-item";
import {
  agregarAlCarrito,
  esDomicilio,
  faltaVariante,
  lineasEntrega,
  nombreItem,
  pareceDireccion,
  quitarDelCarrito,
  resumenCarrito,
} from "@/core/engine/flows/pedido";
import { detalleEnFrase, detallesDe, preguntaDetalles, respuestaDetalleInvalido } from "@/core/engine/detalles";
import {
  opcionesAgotadas,
  productoAgotado,
  respuestaOpcionAgotada,
  respuestaProductoAgotado,
  respuestaUnidadesNoAlcanzan,
  unidadesQueNoAlcanzan,
} from "@/core/catalogo/stock-opcion";
import { segunTrato, tratoDe } from "@/core/ai/trato";
import { cerradoParaPedidos, mensajeCerrado } from "@/core/engine/fuera-de-horario";
import { formatoPrecio } from "@/core/moneda";

export interface RespondResult {
  /** Lead creado o actualizado tras procesar el mensaje. */
  lead: Lead;
  /**
   * T-199: preguntas que la IA no supo responder ("consultar_tienda").
   * `handleIncoming` se las avisa a la dueña; solo las llena el agente.
   */
  consultasTienda?: string[];
  /** T-202: la IA pasó la conversación a la dueña; el motivo va en el aviso. */
  pasarAPersona?: string;
  /** T-205: el cliente mandó los datos de cierre completos; \`handle.ts\` avisa a la dueña. */
  cierreTienda?: DatosCierre;
  /** Mensajes a enviar al cliente, en orden. */
  messages: OutgoingMessage[];
  /** T-237: qué propuso la IA y si el código cambió su respuesta (solo el modo agente). */
  diagnostico?: DiagnosticoTurno;
  /**
   * `true` cuando el motor NO reconoció el mensaje (cayó al fallback, o no
   * matcheó ninguna modalidad de entrega). `handleIncoming` usa esta señal
   * para, si hay IA disponible, intentar traducir el mensaje a una opción
   * real del negocio y volver a correr el motor UNA sola vez (ver
   * `interpretableOptions`). No afecta el comportamiento sin IA.
   */
  unrecognized?: boolean;
}

/** Respuestas rápidas para el paso de confirmación de cita. */
const CONFIRM_OPTIONS = ["Sí, confirmar", "Cambiar fecha"];

/**
 * Recordatorio de la cita vigente (T-20) cuando `config.messages.citaVigente`
 * no está configurado. Campo opcional a propósito: hacerlo obligatorio en
 * `MessageTemplates` forzaría a tocar todos los configs y plantillas
 * existentes por un mensaje que la mayoría de los negocios ni necesita editar.
 */
const DEFAULT_CITA_VIGENTE =
  "¡Hola {{nombre}}! Ya tiene agendado {{servicio}} para {{fecha}}. Si necesita cambiar algo o tiene otra consulta, cuénteme 🙂";

/**
 * Defaults de los mensajes del flujo de pedido (T-21), todos opcionales por
 * el mismo motivo que `DEFAULT_CITA_VIGENTE`: obligarlos en `MessageTemplates`
 * forzaría a tocar todos los configs existentes por un flujo que la mayoría
 * de los negocios (los que agendan) ni usa.
 */
const DEFAULT_ASK_CANTIDAD = "¿Cuántas unidades de {{servicio}} quiere, {{nombre}}?";
/** Exportado (T-48): el modo agente cierra el pedido con la misma pregunta. */
export const DEFAULT_ASK_CONFIRM_PEDIDO = "¿Confirma su pedido?";
/**
 * T-21/PR5: entre que el cliente confirma y la dueña acepta/rechaza por
 * WhatsApp, el pedido queda "en revisión" — ya no se confirma directo, ver
 * el bloque `esperando_confirmacion`.
 */
const DEFAULT_ESPERANDO_APROBACION =
  "¡Gracias {{nombre}}! Su pedido quedó en revisión, en un momento le confirmamos 🙏";
/**
 * Exportado (T-21/PR5): `handle.ts` lo usa para el mensaje al cliente cuando
 * la DUEÑA acepta — ya no se envía desde acá (ver el bloque `esperando_confirmacion`).
 */
export const DEFAULT_PEDIDO_CONFIRMADO =
  "¡Gracias {{nombre}}! Su pedido quedó confirmado. En breve lo contactamos para coordinar la entrega.";
/** Exportado (T-21/PR5): `handle.ts` lo usa cuando la dueña rechaza el pedido. */
export const DEFAULT_PEDIDO_RECHAZADO =
  "Uy {{nombre}}, no pudimos confirmar su pedido esta vez. Cualquier cosa cuénteme y vemos qué opciones hay 🙏";
const DEFAULT_PEDIDO_VIGENTE =
  "¡Hola {{nombre}}! Ya tiene un pedido confirmado con nosotros. Si quiere hacer un pedido nuevo o tiene otra consulta, cuénteme 🙂";

/** Pregunta fija (no configurable, como el resto de la micro-copy de interrupción) tras agregar un producto. */
const ASK_ALGO_MAS = "¿Quiere agregar algo más a su pedido?";
const ALGO_MAS_DONE_OPTION = "No, eso es todo";
export const PEDIDO_CONFIRM_OPTIONS = ["Sí, confirmar", "Agregar más"];
/** T-36: se pide solo si el cliente eligió una modalidad a domicilio. */
export const ASK_DIRECCION = "¿A qué dirección se lo enviamos? Incluya el barrio y alguna referencia 🏠";

/** Crea un lead nuevo a partir del primer mensaje. Exportado: lo reutiliza `agent.ts`. */
export function createLead(message: IncomingMessage, now: Date): Lead {
  const iso = now.toISOString();
  return {
    id: randomUUID(),
    businessSlug: message.businessSlug,
    channel: message.channel,
    contact: message.from,
    state: "nuevo",
    stage: "inicio",
    createdAt: iso,
    updatedAt: iso,
    lastInboundAt: message.timestamp,
    followUpsSent: [],
    // T-120: acá se guarda casi siempre — el `referral` viene en el mensaje
    // que abre el chat desde el anuncio, que es el que crea el lead.
    ...(message.origen && { origen: message.origen }),
  };
}

/** Formatea un precio según la moneda/locale del negocio. */
function formatPrice(config: BusinessConfig, price: number): string {
  return formatoPrecio(price, config.currency, config.locale);
}

/** Variables generales del lead para las plantillas. */
function leadVars(lead: Lead, config: BusinessConfig): TemplateVars {
  const service = config.services.find((s) => s.id === lead.serviceId);
  return {
    nombre: lead.name ?? "",
    servicio: service?.name ?? "",
    fecha: lead.tentativeDate ?? "",
    entrega: lead.entrega ?? "",
    negocio: config.name,
    agenda: config.bookingUrl ?? "",
  };
}

/** Variables específicas de un servicio para la plantilla de info. */
function serviceVars(service: Service, config: BusinessConfig): TemplateVars {
  return {
    servicio: service.name,
    descripcion: service.description,
    precio: formatPrice(config, service.price),
    // T-21: vacío cuando el ítem no tiene duración (un producto). La plantilla
    // `serviceInfo` de un rubro que vende no debería nombrarla; si igual la
    // nombra, sale la etiqueta sin número en vez de "undefined minutos".
    duracion: service.durationMinutes ? `${service.durationMinutes} minutos` : "",
    negocio: config.name,
  };
}

/** El menú de opciones = los nombres de los servicios disponibles (T-222: sin los agotados). */
function menuOptions(config: BusinessConfig): string[] {
  return availableServices(config.services)
    .filter((s) => !productoAgotado(s))
    .map((s) => s.name);
}

/** Menú reducido a los ítems de modo "pedido" (T-21): lo que se ofrece al preguntar "¿algo más?". */
function pedidoMenuOptions(config: BusinessConfig): string[] {
  return availableServices(config.services)
    .filter((s) => modoDelItem(s, config.catalogo) === "pedido" && !productoAgotado(s))
    .map((s) => s.name);
}

/** Lo que el motor no puede leer del texto pero el webhook sí sabe del mensaje. */
export interface ContextoRespaldo {
  /** T-227: id del producto cuya foto cita el cliente (ver `productoCitado`). */
  productoCitado?: string;
}

/**
 * Procesa un mensaje entrante y devuelve el lead actualizado + las respuestas.
 *
 * @param existing Lead actual o `null` si es la primera vez que escribe.
 * @param message  Mensaje entrante normalizado.
 * @param config   Configuración del negocio.
 * @param now      Momento actual (inyectable para tests deterministas).
 */
export function respond(
  existing: Lead | null,
  message: IncomingMessage,
  config: BusinessConfig,
  now: Date = new Date(),
  contexto: ContextoRespaldo = {},
): RespondResult {
  const lead: Lead = existing ? { ...existing } : createLead(message, now);
  lead.lastInboundAt = message.timestamp;
  lead.updatedAt = now.toISOString();

  const messages: OutgoingMessage[] = [];
  const reply = (text: string, options?: string[]) =>
    messages.push({ to: message.from, text, options });

  // Comando de reinicio: en CUALQUIER etapa, "cancelar"/"reiniciar"/"empezar
  // de nuevo" arranca de cero (mismo id/contacto, pero se borra lo
  // capturado). Es la vía de escape si la conversación quedó confusa.
  if (existing && isResetRequest(message.text)) {
    limpiarDatosCapturados(lead);
    lead.stage = "menu_enviado"; // acá sí se manda el menú de una, no queda en "inicio"
    reply(render(config.messages.welcome, leadVars(lead, config)), menuOptions(config));
    return { lead, messages };
  }

  /** Une dos fragmentos en un solo mensaje (info del servicio + pregunta). */
  const joinParts = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

  // T-227: «dame 2 en talla 12 de esta» citando una foto no nombra el
  // producto; el agente lo resuelve con la foto citada, pero si la IA falla
  // (tardó, respuesta inválida) responde este motor, que solo leía el texto y
  // contestaba "no te entendí". Lo que el texto nombre gana: si el cliente
  // escribe otra referencia citando la foto, manda lo que escribió. Solo
  // donde se está eligiendo (menú, carrito abierto): con un pedido ya
  // confirmado, citar una foto ("qué linda") no debe arrancar uno nuevo.
  const citado = contexto.productoCitado
    ? config.services.find((s) => s.id === contexto.productoCitado)
    : undefined;
  const productoDelMensaje = () => matchService(message.text, config.services) ?? citado;

  /**
   * Si el mensaje es una INTERRUPCIÓN (pedido de menú o saludo) en vez de la
   * respuesta a lo que se le preguntó, arma esa respuesta sin tocar el dato
   * pendiente ni la etapa. Es lo que evita que "me repites las opciones?"
   * quede guardado tal cual como si fuera el nombre/la fecha/la
   * confirmación. Devuelve `null` si no es una interrupción reconocida (el
   * llamador sigue con su propia lógica para esa etapa).
   */
  const interruption = (
    pendingText: string,
    pendingOptions?: string[],
  ): { text: string; options?: string[] } | null => {
    if (isMenuRequest(message.text)) {
      const lista = menuOptions(config).join(", ");
      return {
        text: joinParts(`Nuestros servicios: ${lista}.`, pendingText),
        options: pendingOptions,
      };
    }
    if (isGreeting(message.text)) {
      return { text: joinParts("¡Hola de nuevo! 👋", pendingText), options: pendingOptions };
    }
    return null;
  };

  /** Pide confirmar la cita: pasa a `esperando_confirmacion` y devuelve la pregunta. */
  const askConfirmText = (): string => {
    lead.stage = "esperando_confirmacion";
    if (lead.state === "nuevo") lead.state = "interesado";
    return render(config.messages.askConfirm, leadVars(lead, config));
  };

  /**
   * Decide el siguiente paso una vez que ya tenemos el nombre: si el ítem
   * elegido es de modo "pedido" (T-21), pasa directo a pedir cantidad — no
   * tiene sentido preguntarle la modalidad de entrega ni una fecha a quien
   * quiere comprar una harina. Si no, sigue el funnel de siempre: modalidad
   * de entrega (solo si el negocio la activó y aún no la eligió), fecha, y
   * por último confirmación.
   */
  const nextAfterName = (): { text: string; options?: string[] } => {
    const service = config.services.find((s) => s.id === lead.serviceId);
    if (service && modoDelItem(service, config.catalogo) === "pedido") {
      lead.stage = "esperando_cantidad";
      return { text: render(config.messages.askCantidad ?? DEFAULT_ASK_CANTIDAD, leadVars(lead, config)) };
    }
    if (config.pedidos?.enabled && !lead.entrega) {
      lead.stage = "esperando_entrega";
      return { text: config.pedidos.pregunta, options: config.pedidos.opciones };
    }
    if (!lead.tentativeDate) {
      lead.stage = "esperando_fecha";
      return { text: render(config.messages.askDate, leadVars(lead, config)) };
    }
    return { text: askConfirmText(), options: CONFIRM_OPTIONS };
  };

  /**
   * Pregunta si el cliente quiere agregar algo más al pedido, mostrando el
   * detalle del carrito hasta ahora. Punto de entrada compartido: se llega
   * acá tanto después de cargar una cantidad como al declinar la
   * confirmación de un pedido (T-21).
   */
  const askAlgoMasText = (): { text: string; options?: string[] } => {
    lead.stage = "carrito_abierto";
    const resumen = resumenCarrito(lead.items ?? [], config.services, config, lead.entrega);
    return {
      text: joinParts(resumen, ASK_ALGO_MAS),
      options: [...pedidoMenuOptions(config), ALGO_MAS_DONE_OPTION],
    };
  };

  /**
   * T-36: cierre de un pedido. Antes de confirmarlo se pregunta la modalidad
   * (si el negocio la usa) y, si es a domicilio, la dirección — un pedido a
   * domicilio sin dirección no se puede entregar. El resumen que confirma el
   * cliente ya trae las dos cosas, así no hay sorpresas en la puerta.
   */
  const askConfirmPedidoReply = (): { text: string; options?: string[] } => {
    lead.stage = "esperando_confirmacion";
    if (lead.state === "nuevo") lead.state = "interesado";
    const resumen = joinParts(
      resumenCarrito(lead.items ?? [], config.services, config, lead.entrega),
      lineasEntrega(lead.entrega, lead.direccion),
    );
    return {
      text: joinParts(
        resumen,
        render(config.messages.askConfirmPedido ?? DEFAULT_ASK_CONFIRM_PEDIDO, leadVars(lead, config)),
      ),
      options: PEDIDO_CONFIRM_OPTIONS,
    };
  };

  const trato = tratoDe(config);
  // T-221: cerrado (y el negocio no toma pedidos fuera de horario): se puede
  // preguntar, pero no empezar ni confirmar un pedido.
  const abreA = cerradoParaPedidos(config, now);
  /**
   * T-222: si el cliente eligió algo que se acabó, se le dice y se queda en
   * el menú (o en el carrito, si ya tenía algo), en vez de pedirle nombre y
   * cantidad para frenarlo recién al confirmar. `null` si no está agotado.
   */
  const agotadoElegido = (s: Service): { text: string; options?: string[] } | null => {
    if (modoDelItem(s, config.catalogo) !== "pedido" || !productoAgotado(s)) return null;
    const aviso = respuestaProductoAgotado(nombreItem(s), trato);
    if ((lead.items?.length ?? 0) > 0) {
      lead.stage = "carrito_abierto";
      return { text: aviso, options: [...pedidoMenuOptions(config), ALGO_MAS_DONE_OPTION] };
    }
    lead.stage = "menu_enviado";
    return { text: aviso, options: menuOptions(config) };
  };

  /**
   * T-219: el motor sin IA no pedía la talla. Atiende toda la conversación
   * cuando el negocio llega al tope de IA del mes (o la IA falla), y la dueña
   * de una tienda de ropa recibía pedidos sin talla. Ahora, antes de seguir,
   * se pregunta el detalle que le falte a cualquier línea del carrito,
   * ofreciendo solo las opciones con unidades. `null` si no falta ninguno.
   */
  const pedirDetalle = (): { text: string; options?: string[] } | null => {
    const falta = faltaVariante(lead.items ?? [], config.services);
    if (!falta) return null;
    const { service } = falta;
    const agotadas = opcionesAgotadas(service);
    const detalles = detallesDe(service);
    if (detalles.length === 1 && detalles[0].opciones.every((o) => agotadas.includes(o))) {
      // Todas agotadas: no hay qué preguntar. Se saca del carrito y se sigue
      // con lo demás, en vez de dejar al cliente atascado eligiendo talla.
      lead.items = quitarDelCarrito(lead.items, service.id);
      const aviso = respuestaOpcionAgotada(service, "", nombreItem(service), trato);
      if ((lead.items?.length ?? 0) > 0) {
        const next = askAlgoMasText();
        return { text: joinParts(aviso, next.text), options: next.options };
      }
      lead.stage = "menu_enviado";
      return {
        text: joinParts(aviso, segunTrato(trato, "¿Le muestro otro producto?", "¿Te muestro otro producto?")),
        options: menuOptions(config),
      };
    }
    lead.stage = "esperando_detalle";
    lead.serviceId = service.id;
    return { text: preguntaDetalles(service, nombreItem(service), trato, agotadas, false) };
  };

  /**
   * T-219: anota la talla en la línea que la esperaba. Una talla agotada no se
   * anota: se le dice cuáles hay (el mismo texto que usa la IA) y se sigue
   * esperando. Antes el inventario lo frenaba recién al confirmar y el cliente
   * no se enteraba a tiempo.
   */
  const anotarDetalle = (service: Service, variante: string): { text: string; options?: string[] } => {
    if (opcionesAgotadas(service).includes(variante)) {
      lead.stage = "esperando_detalle";
      lead.serviceId = service.id;
      return { text: respuestaOpcionAgotada(service, variante, nombreItem(service), trato) };
    }
    const actuales = lead.items ?? [];
    const pendiente = actuales.find((i) => i.serviceId === service.id && i.variante === undefined);
    // T-229: lo mismo que con IA: no se anota más de lo que queda en esa talla.
    const yaEnLaTalla = actuales.find((i) => i.serviceId === service.id && i.variante === variante)?.cantidad ?? 0;
    const quedan = unidadesQueNoAlcanzan(service, yaEnLaTalla + (pendiente?.cantidad ?? 1), variante, 0);
    if (quedan !== undefined) {
      lead.stage = "esperando_detalle";
      lead.serviceId = service.id;
      return { text: respuestaUnidadesNoAlcanzan(service, variante, quedan, nombreItem(service), trato) };
    }
    // Se suma (no se reemplaza): si ya pidió 2 en talla 12 y ahora "1 más" en
    // la 12, son 3; reemplazar dejaría 1.
    lead.items = agregarAlCarrito(
      actuales.filter((i) => i !== pendiente),
      service.id,
      pendiente?.cantidad ?? 1,
      variante,
    );
    return pedirDetalle() ?? askAlgoMasText();
  };

  const siguientePasoPedido = (): { text: string; options?: string[] } => {
    // T-219: nunca se cierra un pedido con una línea sin talla.
    const detalle = pedirDetalle();
    if (detalle) return detalle;
    // T-223: la tienda cierra a su manera (mensaje de la dueña): sin IA se
    // manda ese mensaje igual que con IA, en vez de modalidad, resumen y
    // "¿confirma?", que en esa tienda no aplican (envío cotizado por ciudad).
    if (config.pedidos?.mensajeCierre?.trim()) {
      lead.stage = "esperando_datos_cierre";
      if (lead.state === "nuevo") lead.state = "interesado";
      return { text: mensajeDeCierre(config, lead.items ?? []) };
    }
    if (config.pedidos?.enabled && !lead.entrega) {
      lead.stage = "esperando_entrega";
      return { text: config.pedidos.pregunta, options: config.pedidos.opciones };
    }
    if (esDomicilio(lead.entrega) && !lead.direccion) {
      lead.stage = "esperando_direccion";
      return { text: ASK_DIRECCION };
    }
    return askConfirmPedidoReply();
  };

  // 1) Etapas de captura de datos (tienen prioridad sobre todo lo demás).
  if (lead.stage === "esperando_nombre") {
    const pendingText = render(config.messages.askName, leadVars(lead, config));
    const interrupted = interruption(pendingText);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    lead.name = message.text.trim();
    const next = nextAfterName();
    reply(next.text, next.options);
    return { lead, messages };
  }

  // 1a) Modalidad de entrega (retirar / comer en el local, etc.) — solo
  // existe este stage si el negocio activó `pedidos`.
  if (lead.stage === "esperando_entrega") {
    const opciones = config.pedidos?.opciones ?? [];
    const interrupted = interruption(config.pedidos?.pregunta ?? "", opciones);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    const matched = matchEntrega(message.text, opciones);
    // Sin match: se acepta el texto tal cual (no se le vuelve a preguntar),
    // pero se marca `unrecognized` para que la IA intente mejorarlo a una
    // opción real (ver `interpretableOptions` + `handleIncoming`).
    lead.entrega = matched ?? message.text.trim();
    // T-36: en un pedido, después de la modalidad viene la dirección (si es
    // a domicilio) o la confirmación — nunca una fecha.
    if ((lead.items?.length ?? 0) > 0) {
      const next = siguientePasoPedido();
      reply(next.text, next.options);
      return { lead, messages, unrecognized: !matched };
    }
    if (!lead.tentativeDate) {
      lead.stage = "esperando_fecha";
      reply(render(config.messages.askDate, leadVars(lead, config)));
    } else {
      reply(askConfirmText(), CONFIRM_OPTIONS);
    }
    return { lead, messages, unrecognized: !matched };
  }

  // 1a') Dirección de entrega de un pedido a domicilio (T-36).
  if (lead.stage === "esperando_direccion") {
    const interrupted = interruption(ASK_DIRECCION);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    if (!pareceDireccion(message.text)) {
      reply(ASK_DIRECCION);
      return { lead, messages };
    }
    lead.direccion = message.text.trim();
    const next = askConfirmPedidoReply();
    reply(next.text, next.options);
    return { lead, messages };
  }

  // 1a-bis) Cantidad de UN producto del pedido (T-21) — alternativa a
  // "esperando_fecha" cuando el ítem elegido no es una cita.
  if (lead.stage === "esperando_cantidad") {
    const pendingText = render(
      config.messages.askCantidad ?? DEFAULT_ASK_CANTIDAD,
      leadVars(lead, config),
    );
    const interrupted = interruption(pendingText);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    if (!lead.serviceId) {
      // No debería pasar (este stage siempre se entra con un ítem elegido),
      // pero sin service no hay a qué sumarle cantidad: se cae al fallback.
      reply(render(config.messages.fallback, leadVars(lead, config)), menuOptions(config));
      return { lead, messages, unrecognized: true };
    }
    const cantidad = parseCantidad(message.text);
    if (!cantidad) {
      reply(pendingText);
      return { lead, messages, unrecognized: true };
    }
    lead.items = agregarAlCarrito(lead.items, lead.serviceId, cantidad);
    if (lead.state === "nuevo") lead.state = "interesado";
    // T-219: "2 de la 16" trae la talla en la misma frase; si no, se pregunta.
    const elegido = config.services.find((s) => s.id === lead.serviceId);
    const dicho = elegido && detallesDe(elegido).length > 0 ? detalleEnFrase(elegido, message.text, cantidad).variante : undefined;
    const next = elegido && dicho ? anotarDetalle(elegido, dicho) : pedirDetalle() ?? askAlgoMasText();
    reply(next.text, next.options);
    return { lead, messages };
  }

  // 1a-bis') T-219: a una línea del carrito le falta la talla (u otro detalle).
  if (lead.stage === "esperando_detalle") {
    const falta = faltaVariante(lead.items ?? [], config.services);
    if (!falta) {
      // Ya no falta nada (la dueña quitó los detalles del producto entre
      // medio, por ejemplo): se sigue con el carrito.
      const next = askAlgoMasText();
      reply(next.text, next.options);
      return { lead, messages };
    }
    const { service } = falta;
    const agotadas = opcionesAgotadas(service);
    const pregunta = preguntaDetalles(service, nombreItem(service), trato, agotadas, false);
    const interrupted = interruption(pregunta);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    const lectura = detalleEnFrase(service, message.text);
    if (lectura.varias) {
      // "1 de la 8 y 1 de la 12": el motor anota una a la vez. Se le dice así
      // en vez de "No tenemos esa talla", que sería falso.
      const linea = (lead.items ?? []).find((i) => i.serviceId === service.id && i.variante === undefined);
      reply(
        joinParts(
          segunTrato(
            trato,
            `Anotemos una a la vez 🙏 ¿En cuál quiere las ${linea?.cantidad ?? 1} unidades? Después me dice si quiere agregar otra.`,
            `Anotemos una a la vez 🙏 ¿En cuál quieres las ${linea?.cantidad ?? 1} unidades? Después me dices si quieres agregar otra.`,
          ),
          pregunta,
        ),
      );
      return { lead, messages };
    }
    if (!lectura.variante) {
      reply(respuestaDetalleInvalido(service, message.text, nombreItem(service), trato, agotadas, false));
      return { lead, messages };
    }
    const next = anotarDetalle(service, lectura.variante);
    reply(next.text, next.options);
    return { lead, messages };
  }

  // 1a-ter) Carrito abierto (T-21): ya hay ≥1 producto cargado, se le
  // preguntó si quiere agregar algo más. Un producto nuevo se suma al
  // carrito; "no"/"eso es todo" pasa a confirmar el pedido completo.
  if (lead.stage === "carrito_abierto") {
    const resumenActual = resumenCarrito(lead.items ?? [], config.services, config, lead.entrega);
    const pendingText = joinParts(resumenActual, ASK_ALGO_MAS);
    const opciones = [...pedidoMenuOptions(config), ALGO_MAS_DONE_OPTION];
    const interrupted = interruption(pendingText, opciones);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }

    const nuevoItem = productoDelMensaje();
    const agotadoCarrito = nuevoItem && agotadoElegido(nuevoItem);
    if (agotadoCarrito) {
      reply(agotadoCarrito.text, agotadoCarrito.options);
      return { lead, messages };
    }
    if (nuevoItem && modoDelItem(nuevoItem, config.catalogo) === "pedido" && abreA) {
      reply(mensajeCerrado(abreA, trato));
      return { lead, messages };
    }
    if (nuevoItem && modoDelItem(nuevoItem, config.catalogo) === "pedido") {
      lead.serviceId = nuevoItem.id;
      lead.stage = "esperando_cantidad";
      const info = render(config.messages.serviceInfo, serviceVars(nuevoItem, config));
      const askCantidadText = render(
        config.messages.askCantidad ?? DEFAULT_ASK_CANTIDAD,
        leadVars(lead, config),
      );
      reply(joinParts(info, askCantidadText));
      return { lead, messages };
    }

    if (looksLikeDone(message.text)) {
      const next = siguientePasoPedido();
      reply(next.text, next.options);
      return { lead, messages };
    }

    // Ni un producto reconocido ni una señal de "ya terminé": se repite la
    // pregunta en vez de adivinar.
    reply(pendingText, opciones);
    return { lead, messages, unrecognized: true };
  }

  // T-223: se le mandó el mensaje de cierre de la tienda y se esperan sus datos.
  // Sin IA no se separan nombre, teléfono y dirección: el texto va tal cual a
  // la dueña (`handle.ts` le avisa y pausa el asistente con este cliente).
  if (lead.stage === "esperando_datos_cierre") {
    const interrupted = interruption(recordatorioDatosCierre(trato));
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    if (!pareceDatosDeCierre(message.text)) {
      reply(recordatorioDatosCierre(trato));
      return { lead, messages };
    }
    const cierreTienda: DatosCierre = { ...(lead.name && { nombre: lead.name }), texto: message.text.trim() };
    // Se sale de la etapa: un mensaje después no es "otra vez los datos" ni
    // vuelve a avisarle a la dueña. El carrito queda para el aviso.
    lead.stage = "menu_enviado";
    reply(segunTrato(trato, RESPUESTA_CIERRE_RECIBIDO, RESPUESTA_CIERRE_RECIBIDO_TU));
    return { lead, messages, cierreTienda };
  }

  if (lead.stage === "esperando_fecha") {
    const pendingText = render(config.messages.askDate, leadVars(lead, config));
    const interrupted = interruption(pendingText);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }
    const fecha = normalizeDateText(message.text);
    // Vacío (solo puntuación/muletillas: "???", "no sé") o no parece
    // hablar de una fecha en absoluto ("me repites las opciones que hay"):
    // se re-pregunta en vez de guardar cualquier cosa como si fuera la fecha.
    if (!fecha || !looksLikeDate(fecha)) {
      reply(pendingText);
      return { lead, messages };
    }
    lead.tentativeDate = fecha;
    reply(askConfirmText(), CONFIRM_OPTIONS);
    return { lead, messages };
  }

  // 1b) Confirmación de la cita, o del pedido (T-21) si el carrito tiene
  // algo cargado — el propio `lead.items` es la señal de cuál de los dos es.
  if (lead.stage === "esperando_confirmacion") {
    const esPedido = (lead.items?.length ?? 0) > 0;
    const resumenPedido = esPedido
      ? joinParts(
          resumenCarrito(lead.items!, config.services, config, lead.entrega),
          lineasEntrega(lead.entrega, lead.direccion),
        )
      : "";
    const pendingText = esPedido
      ? joinParts(
          resumenPedido,
          render(config.messages.askConfirmPedido ?? DEFAULT_ASK_CONFIRM_PEDIDO, leadVars(lead, config)),
        )
      : render(config.messages.askConfirm, leadVars(lead, config));
    const opciones = esPedido ? PEDIDO_CONFIRM_OPTIONS : CONFIRM_OPTIONS;
    const interrupted = interruption(pendingText, opciones);
    if (interrupted) {
      reply(interrupted.text, interrupted.options);
      return { lead, messages };
    }

    if (isAffirmative(message.text)) {
      if (esPedido && abreA) {
        // El carrito se conserva: cuando abra, el "sí" lo confirma.
        reply(mensajeCerrado(abreA, trato));
        return { lead, messages };
      }
      if (esPedido) {
        // T-21/PR5: NO pasa a "pagado" todavía — queda en revisión hasta que
        // la dueña acepte o rechace por WhatsApp (ver `handle.ts`, que es
        // quien descuenta el stock y le manda el aviso en este mismo punto).
        // El estado sigue "interesado": recién se mueve a "pagado"/"perdido"
        // cuando la dueña responde.
        lead.stage = "esperando_aprobacion";
        reply(
          joinParts(
            resumenPedido,
            render(config.messages.esperandoAprobacion ?? DEFAULT_ESPERANDO_APROBACION, leadVars(lead, config)),
          ),
        );
        return { lead, messages };
      }
      lead.state = transition(lead.state, "agendado");
      lead.stage = "datos_completos";
      reply(render(config.messages.captured, leadVars(lead, config)));
      return { lead, messages };
    }

    if (esPedido) {
      // No tiene sentido "pedir una fecha nueva" para un pedido: vuelve al
      // carrito para seguir agregando o revisando lo que ya cargó.
      const next = askAlgoMasText();
      reply(next.text, next.options);
      return { lead, messages };
    }

    // ¿Trajo una fecha nueva directamente ("mejor el sábado")? Se actualiza
    // sin volver a pedirla por separado.
    const nuevaFecha = normalizeDateText(message.text);
    if (nuevaFecha && looksLikeDate(nuevaFecha)) {
      lead.tentativeDate = nuevaFecha;
      reply(askConfirmText(), CONFIRM_OPTIONS);
      return { lead, messages };
    }

    // Genuinamente ambiguo ("no", "cambiar fecha"): se vuelve a pedir.
    lead.stage = "esperando_fecha";
    reply(render(config.messages.askDate, leadVars(lead, config)));
    return { lead, messages };
  }

  // 1b-bis) Pedido en revisión (T-21/PR5): ya se avisó a la dueña por
  // WhatsApp y se espera su sí/no — no hay nada que el cliente pueda hacer
  // acá salvo esperar (o "cancelar", que ya se maneja arriba de todo el
  // funnel). Siempre la misma respuesta, sin importar qué escriba.
  if (lead.stage === "esperando_aprobacion") {
    reply(render(config.messages.esperandoAprobacion ?? DEFAULT_ESPERANDO_APROBACION, leadVars(lead, config)));
    return { lead, messages };
  }

  // 1c) Ya se confirmó una cita (o se aceptó un pedido) y no hay ningún dato
  // pendiente que capturar. Bloque propio ANTES de la selección de servicio
  // (2) y del saludo (4): sin esto, un "Hola" caía en el saludo genérico y
  // bajaba el stage a "menu_enviado" perdiendo la cita/pedido ya hecho; y
  // elegir OTRO ítem arrastraba la fecha/modalidad/carrito anterior porque
  // `nextAfterName` las encontraba ya cargadas y saltaba directo a confirmar
  // con ellas.
  if (lead.stage === "datos_completos") {
    const nuevoServicio = matchService(message.text, config.services);
    if (nuevoServicio && productoAgotado(nuevoServicio) && modoDelItem(nuevoServicio, config.catalogo) === "pedido") {
      // Sin cambiar de etapa: el pedido anterior sigue vigente.
      reply(respuestaProductoAgotado(nombreItem(nuevoServicio), trato));
      return { lead, messages };
    }
    if (nuevoServicio && abreA && modoDelItem(nuevoServicio, config.catalogo) === "pedido") {
      reply(mensajeCerrado(abreA, trato));
      return { lead, messages };
    }
    if (nuevoServicio) {
      // Reserva/pedido nuevo sobre uno ya confirmado: se conserva el nombre,
      // se limpia lo que era del anterior (no aplica a este ítem) y se pide
      // de nuevo lo que falte. Mismo criterio que ya usa el modo agente
      // (`agent.ts`) ante esta misma situación.
      lead.serviceId = nuevoServicio.id;
      lead.tentativeDate = undefined;
      lead.entrega = undefined;
      lead.appointmentAt = undefined;
      // T-21: "pedir de nuevo" es un PEDIDO NUEVO, no un agregado al que ya
      // se entregó — el carrito viejo no debe colarse en este.
      lead.items = undefined;
      if (lead.monedaPago) lead.monedaPago = null; // T-164: pedido nuevo, se vuelve a preguntar
      const info = render(config.messages.serviceInfo, serviceVars(nuevoServicio, config));
      const next = nextAfterName();
      reply(joinParts(info, next.text), next.options);
      return { lead, messages };
    }

    const rule = matchRule(message.text, config.ai?.reglas);
    if (rule) {
      reply(rule.respuesta);
      return { lead, messages };
    }

    // Saludo o cualquier otra cosa: se recuerda la cita/pedido vigente sin
    // bajar el stage ni re-mandar el menú.
    const fueUnPedido = (lead.items?.length ?? 0) > 0;
    reply(
      render(
        fueUnPedido
          ? config.messages.pedidoVigente ?? DEFAULT_PEDIDO_VIGENTE
          : config.messages.citaVigente ?? DEFAULT_CITA_VIGENTE,
        leadVars(lead, config),
      ),
    );
    return { lead, messages };
  }

  // 2) Selección de servicio (desde inicio, menú o info).
  const service = productoDelMensaje();
  const agotadoMenu = service && agotadoElegido(service);
  if (agotadoMenu) {
    reply(agotadoMenu.text, agotadoMenu.options);
    return { lead, messages };
  }
  if (service && abreA && modoDelItem(service, config.catalogo) === "pedido") {
    // Se le dice el precio (preguntar se puede) y que a esta hora no se toma el pedido.
    lead.stage = "menu_enviado";
    reply(joinParts(render(config.messages.serviceInfo, serviceVars(service, config)), mensajeCerrado(abreA, trato)));
    return { lead, messages };
  }
  if (service) {
    lead.serviceId = service.id;
    if (lead.state === "nuevo") lead.state = "interesado";
    // T-88: "corte caballero hoy a las 5" trae la fecha en la misma frase.
    // Se guarda para no volver a preguntarla (`nextAfterName` salta la
    // pregunta si ya hay fecha). Solo en lo que se agenda: un pedido no
    // lleva fecha.
    if (modoDelItem(service, config.catalogo) !== "pedido") {
      lead.tentativeDate = extraerFechaDeFrase(message.text) ?? lead.tentativeDate;
    }
    const info = render(config.messages.serviceInfo, serviceVars(service, config));

    // Un solo mensaje: info del servicio + la siguiente pregunta del funnel.
    if (!lead.name) {
      lead.stage = "esperando_nombre";
      reply(joinParts(info, render(config.messages.askName, leadVars(lead, config))));
    } else {
      const next = nextAfterName();
      reply(joinParts(info, next.text), next.options);
    }
    return { lead, messages };
  }

  // 3) Reglas rápidas del negocio (keyword → respuesta exacta). Tienen
  // prioridad sobre el saludo/fallback y sobre la IA; no alteran el funnel.
  const rule = matchRule(message.text, config.ai?.reglas);
  if (rule) {
    reply(rule.respuesta);
    return { lead, messages };
  }

  // 4) Saludo o primer contacto → menú de bienvenida.
  if (lead.stage === "inicio" || isGreeting(message.text)) {
    // T-88: "¿Tiene turno hoy a las 5?" llega sin servicio, pero con la
    // hora: se guarda para no volver a preguntarla después de elegir el
    // servicio y dar el nombre.
    lead.tentativeDate = extraerFechaDeFrase(message.text) ?? lead.tentativeDate;
    reply(render(config.messages.welcome, leadVars(lead, config)), menuOptions(config));
    lead.stage = "menu_enviado";
    return { lead, messages };
  }

  // 5) No se entendió → fallback con el menú.
  reply(render(config.messages.fallback, leadVars(lead, config)), menuOptions(config));
  return { lead, messages, unrecognized: true };
}

/**
 * Opciones válidas a las que la IA puede traducir un mensaje no reconocido
 * (ver `RespondResult.unrecognized`). Depende de la etapa en la que estaba
 * el lead ANTES de procesar el mensaje: en `esperando_entrega` son las
 * modalidades de pedido; en cualquier otra, los servicios disponibles (más
 * los accesos rápidos configurados, si el negocio los usa como respuesta).
 */
export function interpretableOptions(
  stage: ConversationStage | undefined,
  config: BusinessConfig,
): string[] {
  if (stage === "esperando_entrega" && config.pedidos?.opciones?.length) {
    return config.pedidos.opciones;
  }
  const servicios = availableServices(config.services).map((s) => s.name);
  const botones = config.ai?.botonesMenu ?? [];
  return Array.from(new Set([...servicios, ...botones]));
}
