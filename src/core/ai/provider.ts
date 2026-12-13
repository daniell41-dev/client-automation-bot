/**
 * Interfaz intercambiable de proveedor LLM.
 * El core depende solo de esta interfaz; el adaptador concreto
 * (Groq, OpenAI…) lo inyecta la capa de aplicación.
 */

import type { ConversationTurn, DiaAtencion, ModoItem, PersonaConfig, QuickRule } from "@/core/types";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ImageDescription } from "@/core/ai/image-schema";
import type { PaymentReceiptDescription } from "@/core/ai/payment-receipt-schema";
import type { CompraAnterior } from "@/core/engine/compras-anteriores";

export interface LLMContext {
  businessName: string;
  persona: PersonaConfig;
  /** Últimos N turnos del historial (user + assistant). */
  history: ConversationTurn[];
  /** Texto de la respuesta ya calculada por el motor (plantilla renderizada). */
  draftResponse: string;
  /** Etapa actual del funnel (para que la IA sepa en qué punto está). */
  stage: string;
  /** Información del negocio (conocimiento configurado en "Respuestas y flujos"). */
  knowledge?: string;
}

/** Entrada para extraer una fecha/hora exacta de texto libre del cliente. */
export interface DateExtractionInput {
  /** Texto libre del cliente (p. ej. "el viernes a las 3"). */
  text: string;
  /** Momento actual en ISO 8601, para resolver fechas relativas ("mañana"). */
  nowISO: string;
  /** Zona horaria IANA del negocio (p. ej. "America/Bogota"). */
  timezone: string;
}

/**
 * Entrada para que la IA traduzca un mensaje que el motor NO reconoció a una
 * de las opciones válidas del negocio (red de seguridad, no un reemplazo del
 * motor: éste sigue siendo quien decide el estado del lead).
 */
export interface InterpretInput {
  /** Texto original del cliente, tal cual lo escribió. */
  text: string;
  /** Opciones válidas entre las que debe elegir (nunca inventar otra). */
  options: string[];
  /** Etapa del funnel en la que se produjo el mensaje (contexto). */
  stage: string;
  /** Historial reciente, si hay (contexto opcional). */
  history: ConversationTurn[];
}

/** Resumen de un servicio del catálogo, tal como se le pasa a la IA en modo agente. */
export interface AgentServiceSummary {
  id: string;
  name: string;
  description: string;
  price: number;
  /** Opcional desde T-21: los ítems que se venden no tienen duración. */
  durationMinutes?: number;
  categoria?: string;
  /**
   * T-21: qué persigue el bot con este ítem (ya resuelto con `modoDelItem` —
   * la IA no tiene que adivinarlo). "cita" pide fecha; "pedido" pide
   * cantidad y no fecha. Opcional (default "cita", igual que `modoDelItem`)
   * para no romper fixtures/tests de antes de T-21 que arman este objeto a mano.
   */
  modo?: ModoItem;
  /** T-104: código del producto ("102"); el cliente puede pedirlo así. */
  referencia?: string;
  /** T-203: el color del producto, como lo escribió la dueña. */
  color?: string;
  /** T-203: tiene foto (la IA no ve el link: solo decide mandarla con "mostrar_foto"). */
  conFoto?: boolean;
  /** T-104: opciones del producto (tallas, colores…). La IA pregunta cuál y solo usa estas. */
  variantes?: { nombre: string; opciones: string[] };
  /** T-123: varios detalles (talla, color, estilo). Ver `Service.detalles`. */
  detalles?: { nombre: string; opciones: string[] }[];
  /** T-142: precios por cantidad ya resueltos (ver `engine/precios-mayor.ts`). */
  preciosMayor?: { desde: number; precio: number }[];
  /** T-163: el precio en otras monedas que acepta el negocio, puesto por la dueña. */
  otrosPrecios?: { moneda: string; precio: number }[];
  /** T-179: opciones (tallas) con 0 unidades según el catálogo. */
  agotadas?: string[];
  /** T-222: el producto se acabó del todo (sin unidades, o todas sus tallas en 0). */
  agotado?: boolean;
  /** T-229: unidades que quedan en total (solo si la dueña las controla). */
  quedan?: number;
  /** T-229: unidades que quedan por opción (talla), si se controlan por talla. */
  quedanPorOpcion?: Record<string, number>;
}

/** Lo que el motor ya sabe del cliente antes de este turno. */
export interface AgentLeadState {
  name?: string;
  serviceId?: string;
  tentativeDate?: string;
  entrega?: string;
  /** T-36: dirección de entrega, si ya la dio (solo pedidos a domicilio). */
  direccion?: string;
  /**
   * `true` si la cita/pedido de este cliente YA quedó confirmada. Sin esto,
   * la IA no tiene forma de saberlo y vuelve a pedir datos o a confirmar
   * algo que ya estaba cerrado.
   */
  yaConfirmado: boolean;
  /**
   * T-21/PR5: el cliente ya confirmó el pedido y se está esperando el sí/no
   * de la dueña por WhatsApp. Distinto de `yaConfirmado` — todavía no hay
   * nada resuelto. Opcional (default `false`) para no romper fixtures/tests
   * de antes del PR5 que arman este objeto a mano.
   */
  esperandoAprobacion?: boolean;
  /** T-164: la moneda en que va a pagar y el total ya calculado en ella (si dijo una que no es la principal). */
  pago?: { moneda: string; total: string };
  /** T-166: el total del carrito en cada moneda posible ("Bs. 3.850 · US$ 10 · 10 USDT"), si no dijo en cuál paga. */
  totales?: string;
  /** Cuántas veces seguidas se salió del tema en esta conversación. */
  offTopicCount: number;
  /**
   * T-21: carrito de un pedido en curso — ya resuelto a nombre + cantidad
   * (la IA no tiene que cruzar `servicioId` contra el catálogo ella misma).
   * Vacío/ausente si no hay ítems de pedido cargados todavía.
   */
  items?: { servicioId: string; nombre: string; cantidad: number; variante?: string; nota?: string }[];
  /**
   * T-120: de qué anuncio viene, ya en palabras ("anuncio «Jeans clásicos»").
   * Es contexto para entender qué busca, no una instrucción: va en los datos
   * del cliente, bajo las mismas reglas de seguridad que lo que él escribe.
   */
  origen?: string;
}

/** Contexto completo que necesita la IA para decidir un turno en modo agente. */
export interface AgentTurnInput {
  businessName: string;
  /** Rubro en lenguaje natural (p. ej. "restaurante"), si está configurado. */
  rubro?: string;
  currency: string;
  locale?: string;
  persona: PersonaConfig;
  /** Conocimiento libre del negocio (horarios especiales, políticas, etc.). */
  knowledge?: string;
  /**
   * Reglas rápidas del negocio (keyword → respuesta oficial). En modo guiado
   * tienen prioridad sobre la IA (`matchRule` en `intake.ts`); acá se le
   * pasan como referencia para que no invente una respuesta propia cuando el
   * negocio ya definió la suya.
   */
  reglas?: QuickRule[];
  /** SOLO los servicios disponibles — la IA no debe ofrecer los que no. */
  services: AgentServiceSummary[];
  /**
   * T-118: en un catálogo grande, `services` trae solo lo que el buscador
   * encontró (más carrito y lo recién mostrado). Esto le dice a la IA que hay
   * más, por qué categorías orientar al cliente y si la búsqueda no encontró
   * nada (para que no diga "no lo tenemos" a ciegas).
   */
  catalogoParcial?: {
    total: number;
    categorias: { nombre: string; cantidad: number }[];
    sinResultados: boolean;
  };
  horarios?: DiaAtencion[];
  /**
   * ISO 8601 del momento actual (T-20) — sin esto la IA no tiene forma de
   * saber si "mañana" o "el viernes" ya pasó, o de razonar sobre fechas en
   * general. Se pasa explícito (no `new Date()` adentro del prompt) para que
   * sea inyectable y testeable, igual criterio que el `now` de `respond()`.
   */
  nowISO: string;
  /** Zona horaria IANA del negocio, para mostrar la fecha de hoy en su hora local. */
  timezone: string;
  /** Presente solo si el negocio activó la modalidad de entrega/pedidos. */
  /** T-52: `costoDomicilio` para que la IA pueda contestar cuánto sale el domicilio. */
  pedidos?: { pregunta: string; opciones: string[]; costoDomicilio?: number };
  /** T-205: el negocio cierra los pedidos con su propio mensaje y el paso a la dueña. */
  cierreTienda?: boolean;
  /** T-232: el texto del mensaje de cierre de la dueña: la IA tiene que saber qué formas de pago nombra. */
  mensajeCierre?: string;
  /**
   * T-208: el negocio tiene algo que se agenda con fecha (en TODO el
   * catálogo, no solo lo que ve la IA). Sin agenda, las instrucciones de
   * fecha no se mandan: cada palabra del prompt se paga en cada mensaje.
   */
  tieneAgenda?: boolean;
  /**
   * T-208b: algún producto del negocio (de TODO el catálogo) tiene foto. La
   * acción mostrar_foto depende de esto y no de lo que se ve en este turno:
   * si la lista de acciones cambiara de un mensaje a otro, se rompería la
   * parte repetida del principio del prompt que Google cobra más barata.
   */
  tieneFotos?: boolean;
  /**
   * T-221: el negocio está cerrado y no toma pedidos fuera de horario; dice
   * cuándo abre ("mañana a las 11:00 a. m."). Sin esto, está abierto.
   */
  cerradoHasta?: string;
  lead: AgentLeadState;
  /**
   * T-238: lo que este cliente ya le compró al negocio (los últimos pedidos),
   * para que lo atienda como a alguien que vuelve. Vacío o ausente si es nuevo.
   */
  comprasAnteriores?: CompraAnterior[];
  /**
   * T-121: el negocio tiene catálogo en PDF. El sistema lo manda solo cuando
   * el cliente lo pide; la IA tiene que saberlo para no decir que no hay.
   */
  tieneCatalogoPdf?: boolean;
  /** Historial reciente de la conversación. */
  history: ConversationTurn[];
  /** Mensaje actual del cliente. */
  message: string;
  /** T-203: el cliente responde citando la foto de este producto ("talla 12 de esta"). */
  fotoCitada?: { id: string; nombre: string };
}

/** Entrada de `describeImage`: una foto del cliente ya descargada (T-23.2). */
export interface ImageInput {
  base64: string;
  mimeType: string;
  /** Texto que el cliente mandó junto con la foto, si hay. */
  caption?: string;
}

/** T-46: una nota de voz del cliente ya descargada. `mimeType` sin parámetros ("audio/ogg"). */
export interface AudioInput {
  base64: string;
  mimeType: string;
}

export interface ILLMProvider {
  /**
   * Nombre descriptivo del proveedor/modelo activo (para logs y `pnpm
   * ai:doctor`). Opcional: no todos los proveedores lo necesitan.
   */
  readonly model?: string;
  /**
   * T-194: los tokens que gastó este proveedor desde la última vez que se
   * preguntó (y vuelve a cero). Lo lee `ResilientProvider` al registrar cada
   * llamada en \`uso_ia\`. Opcional: un proveedor que no informa uso no suma.
   */
  consumirUso?(): UsoTokens | undefined;

  /**
   * `true` si el modelo activo puede leer imágenes (T-23.3). Ausente/`false`
   * equivalen a lo mismo: `ResilientProvider` salta este proveedor cuando la
   * entrada trae una imagen, en vez de intentar y fallar.
   */
  readonly supportsVision?: boolean;

  /**
   * Recibe el borrador de respuesta del motor y lo reformula con
   * el tono de la persona configurada para el canal.
   * Preserva todos los datos factuales (precios, duraciones, fechas).
   */
  enhance(context: LLMContext): Promise<string>;

  /**
   * Extrae una fecha/hora exacta del texto libre del cliente y la devuelve en
   * ISO 8601 con offset (p. ej. "2026-06-30T15:00:00-05:00"), o `null` si es
   * ambigua o no incluye hora. Usado para agendar la cita en el calendario.
   */
  extractDateTime(input: DateExtractionInput): Promise<string | null>;

  /**
   * Traduce un mensaje que el motor NO pudo reconocer a una de las opciones
   * válidas, o `null` si no corresponde a ninguna. Nunca devuelve algo que no
   * esté en `input.options` (se valida contra la lista, no se confía a ciegas
   * en la salida del modelo).
   */
  interpret(input: InterpretInput): Promise<string | null>;

  /**
   * Modo agente: la IA decide qué acciones corresponden a este turno (no
   * solo reformula un borrador). Devuelve `null` si la respuesta no es un
   * JSON válido según el contrato — `agent.ts` NUNCA aplica una acción sin
   * antes validarla contra el catálogo/estado real.
   */
  runAgent(input: AgentTurnInput): Promise<AgentResponse | null>;

  /**
   * Lee una imagen del cliente y devuelve lo que se VE, sin interpretar ni
   * afirmar qué producto del catálogo es — ese cruce lo hace el motor
   * (`buscar-producto.ts`, T-23.4). `null` si el modelo no ve imágenes o la
   * respuesta no valida contra el contrato. Optativo: un proveedor sin
   * `supportsVision` no necesita implementarlo.
   */
  describeImage?(input: ImageInput): Promise<ImageDescription | null>;

  /**
   * Lee un comprobante de pago y TRANSCRIBE lo que dice — banco, referencia,
   * monto, fecha — sin opinar sobre si el pago es válido (T-24.2, §1.6 del
   * plan: una captura nunca verifica un pago, esto es solo digitación).
   * `null` si el modelo no ve imágenes o la respuesta no valida contra el
   * contrato. Optativo, hermano de `describeImage`.
   */
  describePaymentReceipt?(input: ImageInput): Promise<PaymentReceiptDescription | null>;

  /**
   * T-46: pasa a texto una nota de voz del cliente, tal cual la dijo, para
   * que el resto del bot la trate como un mensaje escrito. `null` si el
   * proveedor no transcribe audio o no se entendió. Optativo.
   */
  transcribeAudio?(input: AudioInput): Promise<string | null>;
}

/** T-194: tokens de entrada (lo que se le manda) y de salida (lo que responde, razonamiento incluido). */
export interface UsoTokens {
  tokensIn: number;
  tokensOut: number;
}
