/**
 * Tipos normalizados del core.
 *
 * Estos tipos son la "lengua franca" del sistema: el motor (engine) solo habla
 * en términos de estos tipos, sin saber nada de WhatsApp, de Next.js ni de un
 * negocio concreto. Los adaptadores de canal y de almacenamiento son los únicos
 * que traducen entre estos tipos y el mundo exterior.
 *
 * Reglas: este archivo no importa nada de `next/*` ni del SDK de Meta.
 */

/** Estado comercial de un lead a lo largo del embudo de ventas. */
export type LeadState =
  | "nuevo"
  | "interesado"
  | "agendado"
  | "pagado"
  | "perdido"
  | "recurrente";

/** En qué punto de la conversación está el lead (controla qué se le pide después). */
export type ConversationStage =
  | "inicio" // todavía no se le ha mostrado el menú
  | "menu_enviado" // se mostró el menú, esperando que elija servicio
  | "info_enviada" // se dio info del servicio, esperando que pida datos/agendar
  | "esperando_nombre" // se le pidió el nombre
  | "esperando_fecha" // se le pidió la fecha tentativa
  | "esperando_confirmacion" // se le pidió confirmar la cita (Sí/cambiar fecha)
  | "esperando_entrega" // se le preguntó la modalidad (retirar / comer en el local)
  | "esperando_direccion" // T-36: eligió domicilio, se le pidió la dirección
  | "esperando_cantidad" // T-21: se le preguntó cuánto quiere de UN producto del carrito
  | "esperando_detalle" // T-219: a una línea del carrito le falta la talla (u otro detalle); se le preguntó cuál
  | "esperando_datos_cierre" // T-223: sin IA, en una tienda con mensaje de cierre: se le mandó ese mensaje y se esperan sus datos
  | "carrito_abierto" // T-21: tiene ≥1 producto cargado, se le preguntó si quiere algo más
  | "esperando_aprobacion" // T-21/PR5: el cliente confirmó el pedido, se le avisó a la dueña por WhatsApp y se espera su sí/no
  | "datos_completos"; // ya tenemos lo necesario (cita agendada, o pedido aceptado por la dueña)

/** Plataforma por la que llega/sale un mensaje. */
export type Channel = "whatsapp" | "instagram" | "mock";

/** Persona (tono/voz) que usa el bot en un canal concreto. */
export interface PersonaConfig {
  /** Nombre del bot (p. ej. "Isabella"). */
  name: string;
  /** Descripción del tono para el prompt de IA (en inglés o español). */
  tone: string;
  /** Idioma / variedad (p. ej. "español colombiano informal"). */
  language: string;
  /** T-206: cómo se le habla al cliente. Sin valor, "usted" (lo de siempre). */
  trato?: Trato;
}

/** T-206: tú o usted, a elección de cada negocio (la tienda de jeans tutea: "Bella, regálame tus datos"). */
export type Trato = "usted" | "tu";

/** Umbrales de seguimiento soportados en el MVP. */
export type FollowUpThreshold = "2h" | "20h" | "1d" | "3d";

/**
 * Qué persigue el bot cuando el cliente elige este ítem (T-21).
 *
 * El camino es del ÍTEM, no del negocio: un taller mecánico agenda el service
 * y vende el repuesto en la misma conversación, así que un enum por negocio
 * no alcanzaría. Ver `core/engine/modo-item.ts`.
 */
export type ModoItem = "cita" | "pedido";

/** T-154: un dato que se le pide al cliente después de aprobar el pago. */
export interface DatoPostPago {
  etiqueta: string;
  pregunta: string;
  /** Solo se acepta un código de 4 números (se vuelve a pedir si no). */
  codigo4?: boolean;
  /** T-235: solo se acepta un correo (se vuelve a pedir si no parece uno). */
  correo?: boolean;
  /**
   * T-235: los productos (`Service.id`) en los que se pide. Sin esto, en
   * todos (como antes). Una tienda de streaming pide perfil y código para
   * Netflix, pero para iCloud o Canva lo que necesita es el correo.
   */
  servicios?: string[];
}

/**
 * T-235: una pregunta ya decidida para UN pedido: la de la dueña y, si es de
 * un producto en particular, cuál. Se guarda en el lead al aprobar para que
 * un cambio de la configuración a mitad de camino no corra las respuestas.
 */
export interface PreguntaPostPago {
  etiqueta: string;
  pregunta: string;
  codigo4?: boolean;
  correo?: boolean;
  /** Nombre del producto, cuando la pregunta es de uno solo (va en el aviso). */
  producto?: string;
}

/** Un ítem del carrito de un pedido (T-21): qué producto y cuántas unidades. */
export interface CartItem {
  /** `Service.id` del producto. */
  serviceId: string;
  cantidad: number;
  /**
   * T-104: la opción elegida de `Service.variantes` ("30" si las variantes son
   * tallas). El mismo producto en dos tallas son DOS líneas del carrito: el
   * mayorista pide "6 de la 30 y 6 de la 32", y cada talla se prepara aparte.
   * Ausente en un producto sin variantes, o mientras el cliente no la dijo.
   */
  variante?: string;
  /**
   * T-105: lo que el cliente pidió cambiar de ESTA línea ("sin arroz, sin
   * ensalada"). Es una indicación para quien prepara: no cambia el precio.
   */
  nota?: string;
}

/**
 * T-104: las opciones de un producto ("Talla": 28, 30, 32…). El `nombre` lo
 * escribe el dueño, así sirve igual para "Color", "Tamaño" o "Término de la
 * carne" sin código por rubro. Todas las opciones valen el mismo precio.
 */
export interface VariantesItem {
  nombre: string;
  opciones: string[];
}

/** Un servicio que ofrece el negocio (lo personaliza cada `BusinessConfig`). */
export interface Service {
  /** Identificador estable (p. ej. "limpieza-facial"). */
  id: string;
  /** Nombre visible (p. ej. "Limpieza facial profunda"). */
  name: string;
  /** Descripción que se envía cuando el cliente pide info. */
  description: string;
  /** Precio en la moneda de la config. */
  price: number;
  /**
   * T-142: precio unitario al mayor, uno por cada escalón de
   * `catalogo.escalonesMayor` (mismo orden). Sin declarar = siempre `price`.
   * Ver `engine/precios-mayor.ts`.
   */
  preciosMayor?: (number | null)[];
  /**
   * T-163: el precio en otras monedas que acepta el negocio
   * (`BusinessConfig.monedasExtra`), puesto por la dueña: `{ USD: 10, USDT: 10 }`.
   * El sistema nunca convierte; sin precio en una moneda, ese producto no se
   * puede pagar en ella.
   */
  preciosMoneda?: Partial<Record<string, number>>;
  /**
   * Duración en minutos. Opcional desde T-21: una harina no dura nada. Solo
   * tiene sentido (y es obligatoria) en los ítems de modo "cita", que son los
   * únicos que ocupan un tramo de agenda y crean un evento de calendario.
   */
  durationMinutes?: number;
  /** Palabras clave para detectar el servicio en texto libre del cliente. */
  keywords?: string[];
  /** Categoría visible en el catálogo (p. ej. "Entradas", "Faciales"). */
  categoria?: string;
  /** Si es `false`, el bot no lo ofrece en el menú ni lo reconoce. Default `true`. */
  disponible?: boolean;
  /** Si es `true`, aparece en "Servicios reservables" (citas/turnos). */
  reservable?: boolean;
  /**
   * Fuerza el camino de este ítem (T-21). Sin declarar, se deduce de
   * `reservable` y del rubro — ver `modoDelItem`.
   */
  modo?: ModoItem;
  /**
   * Unidades disponibles, para los ítems que se venden. Es solo el valor que
   * el dueño carga a mano en el portal; el descuento por venta vive aparte
   * (ver el PR de inventario), porque este config se reescribe entero en cada
   * guardado y dos ventas simultáneas se pisarían.
   */
  stock?: number;
  /**
   * T-179: unidades por opción del ÚNICO detalle del producto (la talla):
   * { "6": 0, "8": 1 }. Con el mapa, `stock` es la suma (lo calcula
   * `conStockPorOpcion`). Ver `core/catalogo/stock-opcion.ts`.
   */
  stockPorOpcion?: Record<string, number>;
  /**
   * T-224: si el producto controla unidades y cómo ("total", o "porOpcion":
   * una por talla). Es lo ÚNICO de las unidades que se guarda en
   * `negocios.config`: CUÁNTAS hay vive solo en la tabla `inventario`. En
   * memoria, `stock`/`stockPorOpcion` traen las unidades reales leídas de ahí
   * (`conUnidades`); un catálogo guardado antes de T-224 trae los números
   * viejos en vez de esta marca, y se lee igual (ver `controlDeUnidades`).
   */
  unidades?: "total" | "porOpcion";
  /**
   * T-104: código con el que el negocio y sus clientes nombran el producto
   * ("102", "JX-55"). En ropa al por mayor se pide por referencia, no por
   * nombre: "mándeme la 102". El bot la reconoce y la muestra en el pedido.
   */
  referencia?: string;
  /**
   * T-203: el color como lo dicen las clientas ("Azul hielo (azul claro,
   * celeste)"). El buscador y la IA lo leen: antes un color que no estaba
   * escrito en el nombre o la descripción no se encontraba.
   */
  color?: string;
  /** T-203: link público de la foto del producto (bucket `productos`, migración 0038). */
  foto?: string;
  /** T-104: si el producto viene en opciones (tallas, colores…), cuáles hay. */
  variantes?: VariantesItem;
  /**
   * T-123: varios detalles a la vez ("Talla": 28, 30… y "Color": Blanco,
   * Azul). Reemplaza a `variantes` cuando está: el portal nuevo escribe
   * esto, y `variantes` queda para los productos guardados antes (se leen
   * como un solo detalle, ver `engine/detalles.ts`). Cada línea del carrito
   * guarda la combinación elegida en `CartItem.variante`.
   */
  detalles?: VariantesItem[];
}

/**
 * Cómo es el catálogo de un rubro (T-21): con qué palabra se nombra un ítem,
 * qué camino siguen los ítems que no lo declaran, y qué campos tiene sentido
 * mostrarle al dueño.
 *
 * Vive en la plantilla del rubro y se copia al negocio al crearlo. Es lo que
 * antes se adivinaba con una regex sobre el NOMBRE del rubro
 * (`components/rubro-visual.tsx`): si el rubro se llamaba "Kiosco" en vez de
 * "Tienda", el producto terminaba ofreciéndose como turno.
 *
 * Todo opcional a propósito: un negocio sin este bloque se comporta igual que
 * antes de T-21.
 */
export interface CatalogoConfig {
  /** Cómo se llama un ítem en este rubro: "Servicio", "Producto", "Plato", "Repuesto". */
  etiqueta?: { singular: string; plural: string };
  /** Camino de los ítems que no declaran `modo` ni `reservable`. Default "cita". */
  modoPorDefecto?: ModoItem;
  /** Qué campos del ítem tiene sentido editar en este rubro. */
  campos?: {
    duracion?: boolean;
    stock?: boolean;
    categoria?: boolean;
    /** T-110: código del producto ("la 102"). Sin declarar = oculto (ver `catalogo-campos.ts`). */
    referencia?: boolean;
    /** T-110: tallas, colores, estilos. Sin declarar = oculto. */
    detalles?: boolean;
  };
  /**
   * T-22.2: unidades o menos a partir de las cuales se le avisa al dueño que
   * un producto se está por acabar. Opcional — sin declarar, el motor usa un
   * default razonable (ver `DEFAULT_STOCK_MINIMO` en `handle.ts`).
   */
  stockMinimo?: number;
  /**
   * T-142: desde cuántas unidades del pedido (sumando todas las referencias)
   * se cobra al mayor, p. ej. `[6, 12]`. Iguales para todo el catálogo; cada
   * producto pone su precio de cada escalón en `Service.preciosMayor`.
   */
  escalonesMayor?: number[];
}

/** Una regla rápida del bot: si el mensaje contiene una keyword, responde exacto. */
export interface QuickRule {
  /** Palabras clave que disparan la regla (se comparan normalizadas). */
  keywords: string[];
  /** Respuesta exacta que envía el bot. Tiene prioridad sobre la IA. */
  respuesta: string;
}

/** Configuración del "cerebro" del bot: IA + reglas + fallback. */
export interface BotAIConfig {
  /** Si es `false`, no se reformula con IA (solo plantillas y reglas). */
  enabled: boolean;
  /**
   * "agente" (default): la IA decide qué hacer en cada turno (elegir
   * servicio, guardar datos, responder preguntas con criterio, detectar si
   * el cliente se salió del tema) — el motor determinista queda como red de
   * seguridad si la IA falla. "guiado": el funnel de siempre, paso a paso,
   * con la IA solo reformulando el tono. Requiere `enabled: true` y una
   * `persona` configurada para el canal; si falta algo de eso, se usa
   * "guiado" igual.
   */
  modo?: "agente" | "guiado";
  /** Información del negocio con la que responde la IA (conocimiento). */
  knowledge?: string;
  /** Reglas rápidas keyword → respuesta. Tienen prioridad sobre la IA. */
  reglas?: QuickRule[];
  /** Accesos rápidos que se muestran como botones de menú en el chat. */
  botonesMenu?: string[];
  /** Si el bot no entiende, ¿derivar a una persona? */
  derivarHumano?: boolean;
  /**
   * T-105: si el cliente puede pedir cambios a un producto ("sin arroz", "sin
   * salsa"). Default `true`: es lo que pasa en el mostrador de cualquier
   * negocio. Apagado, el bot dice que los productos van como están.
   */
  cambiosEnProductos?: boolean;
}

/**
 * Modalidad de entrega/consumo para negocios que no son de "cita en otro día"
 * (p. ej. un restaurante: retirar en el local vs comer ahí). Opcional: si no
 * está `enabled`, el funnel no pregunta nada de esto (comportamiento actual).
 */
export interface PedidosConfig {
  enabled: boolean;
  /** Pregunta que hace el bot (p. ej. "¿Retirás en el local o comés acá?"). */
  pregunta: string;
  /** Opciones de modalidad (2 a 4), p. ej. ["Retirar en el local", "Comer en el restaurante"]. */
  opciones: string[];
  /**
   * T-52: lo que cobra el negocio por llevar el pedido. Se suma al total
   * (resumen, pedido, comprobante, Wompi) solo cuando el cliente eligió una
   * opción a domicilio. Sin esto o en 0, el domicilio no se cobra aparte.
   */
  costoDomicilio?: number;
  /**
   * T-205: cierre "a la manera de la tienda". Con este texto, el pedido no se
   * cierra con resumen + "¿confirma?" + comprobante: el asistente confirma lo
   * elegido con su precio, manda este mensaje (que pide nombre, teléfono,
   * dirección y forma de pago) y, con los datos, le avisa a la dueña por
   * WhatsApp y se pausa con ese cliente. `{producto}` se cambia por lo elegido.
   */
  mensajeCierre?: string;
  /**
   * T-221: fuera del horario de atención no se toman pedidos: el asistente
   * responde preguntas y dice a qué hora abre. Un restaurante cerrado no puede
   * recibir un pedido y un pago a las 11 de la noche; una tienda que envía al
   * día siguiente sí quiere los pedidos de la noche, por eso es un interruptor.
   */
  soloEnHorario?: boolean;
}

/** T-45: tipo de cuenta, para que el cliente sepa cómo transferir. */
export type TipoCuentaPago = "ahorros" | "corriente" | "billetera" | "llave" | "pago_movil";

/** T-45: una cuenta donde el negocio recibe pagos. */
export interface CuentaPago {
  /** Banco o billetera tal como lo conoce el cliente: "Nequi", "Bancolombia", "Davivienda"... */
  entidad: string;
  tipo: TipoCuentaPago;
  /** Número de cuenta, celular de la billetera o la llave Bre-B. */
  numero: string;
  /** A nombre de quién está: lo que el cliente ve en su app antes de confirmar. */
  titular?: string;
  /** Cédula o NIT del titular; algunos bancos lo piden para inscribir la cuenta. */
  documento?: string;
  /**
   * T-164: qué moneda recibe esta cuenta (Banesco → VES, Binance → USDT). Sin
   * declarar = la moneda principal del negocio.
   */
  moneda?: string;
}

/**
 * Confirmación de pago (T-24.4, Nivel 1 — triaje asistido, `docs/15-plan-vision-tienda.md` §1.6).
 * Sin esto (default), el flujo sigue igual que antes de T-24: la dueña
 * aprueba el pedido con un SÍ/NO plano, sin comprobante de por medio.
 */
export interface PagosConfig {
  /**
   * Si es `true`, al confirmar el pedido el bot NO le avisa a la dueña
   * todavía — le pide al cliente que pague y mande la foto del comprobante.
   * Recién cuando llega la foto se le avisa a la dueña (con los datos leídos
   * + las señales de riesgo) para que apruebe o rechace.
   */
  requiereComprobante?: boolean;
  /**
   * Cuenta/teléfono real que el negocio usa para cobrar (Nequi, Bancolombia,
   * Pago Móvil...) — para la señal "destino no coincide" de `señales-pago.ts`.
   */
  telefonoDestino?: string;
  /**
   * T-33: a dónde paga el cliente. El bot los incluye en el mensaje que pide
   * el comprobante — antes decía "hacé el pago" sin dar ningún número. Si no
   * hay `telefonoDestino`, el número de Nequi también sirve para la señal
   * "destino no coincide".
   */
  datosPago?: {
    nequi?: string;
    llaveBreB?: string;
    titular?: string;
  };
  /**
   * T-45: todas las cuentas donde el negocio recibe plata (Nequi, Daviplata,
   * Bancolombia, Davivienda, llave Bre-B...). Reemplaza a `datosPago`, que
   * solo admitía un Nequi: muchos clientes pagan desde otro banco y el bot
   * tiene que darles número, tipo de cuenta y titular para que se aseguren
   * de que la plata le llega a la dueña. Si hay `cuentas`, `datosPago` se ignora.
   */
  cuentas?: CuentaPago[];
  /**
   * T-45: URL pública de la imagen del QR de cobro (bucket `pagos-qr`,
   * migración 0022). El bot la manda como imagen junto con los datos.
   */
  qrUrl?: string;
  /**
   * Nivel 2 (T-24.5): link de pago con verificación real por webhook
   * firmado. Deliberadamente NO tiene las llaves de Wompi acá — viven en
   * columnas propias de `negocios` (migración 0014), nunca en este JSONB,
   * porque el portal lee `config` entero con el cliente del dueño y se lo
   * pasa tal cual al editor. Este objeto es solo la bandera de
   * comportamiento; `createPaymentGateway(negocioId)` resuelve las llaves
   * aparte, server-only.
   */
  wompi?: {
    enabled?: boolean;
    /** A dónde vuelve el cliente después de pagar (la confirmación real es siempre el webhook). */
    redirectUrl?: string;
  };
}

/** Un tramo horario dentro de un día, "HH:MM" 24hs. */
export interface HourRange {
  /** Hora de apertura "HH:MM". */
  desde: string;
  /** Hora de cierre "HH:MM". */
  hasta: string;
}

/**
 * Horario de atención de UN día de la semana (T-20).
 *
 * `dow` (day of week) numérico y no un nombre de día en texto libre — es lo
 * que permite validar una cita por código (`core/engine/horarios.ts`) sin
 * tener que normalizar tildes/mayúsculas/abreviaturas contra algo como
 * "Lunes a viernes". Mismo criterio que `Date.getDay()`: 0 = domingo,
 * 6 = sábado.
 *
 * `tramos` admite más de uno para el corte de mediodía (9-13 y 15-19): sin
 * eso, un negocio así tendría que declarar un solo tramo 9-19 y el bot
 * aceptaría citas a las 14. Vacío (o `abierto: false`) = cerrado ese día.
 */
export interface DiaAtencion {
  /** 0 = domingo … 6 = sábado. */
  dow: number;
  abierto: boolean;
  tramos: HourRange[];
}

/** Configuración de un seguimiento (cuándo y con qué mensaje). */
export interface FollowUpConfig {
  threshold: FollowUpThreshold;
  /** Minutos desde el último mensaje del cliente tras los cuales aplica. */
  afterMinutes: number;
  /** Plantilla del mensaje de seguimiento (admite variables `{{...}}`). */
  message: string;
}

/** Plantillas de mensajes del negocio. Admiten variables `{{nombre}}`, etc. */
export interface MessageTemplates {
  /** Saludo inicial + invitación a elegir un servicio. */
  welcome: string;
  /** Pedir el nombre del cliente. */
  askName: string;
  /** Pedir la fecha tentativa. */
  askDate: string;
  /** Pedir confirmación de la cita. Variables: {{nombre}} {{servicio}} {{fecha}}. */
  askConfirm: string;
  /** Info de un servicio. Variables: {{servicio}} {{descripcion}} {{precio}} {{duracion}}. */
  serviceInfo: string;
  /** Mensaje final cuando la cita queda agendada. Variables: {{nombre}} {{servicio}} {{fecha}} {{agenda}}. */
  captured: string;
  /** Respuesta cuando no se entendió el mensaje. */
  fallback: string;
  /**
   * Recordatorio de la cita vigente (T-20): lo que responde el motor
   * determinista cuando el lead ya confirmó (`datos_completos`) y escribe
   * algo que no es ni elegir otro servicio ni una regla rápida (un saludo,
   * un "gracias", etc.) — sin bajar el stage ni re-mandar el menú. Opcional:
   * sin configurar, se usa un default razonable (ver `responder.ts`).
   */
  citaVigente?: string;
  /** T-21: pedir cuánto quiere de un producto. Variables: {{nombre}} {{servicio}}. */
  askCantidad?: string;
  /**
   * T-21: pedir confirmación de un pedido (varios ítems, no una fecha). El
   * motor le antepone el detalle del carrito y el total — este texto es solo
   * el cierre ("¿confirmás tu pedido?"), no necesita variables.
   */
  askConfirmPedido?: string;
  /**
   * T-21/PR5: lo que se le dice al cliente justo después de confirmar el
   * pedido, mientras se espera que la dueña lo acepte o lo rechace por
   * WhatsApp — el motor le antepone el detalle del carrito y el total, este
   * texto es solo el cierre ("quedó en revisión").
   */
  esperandoAprobacion?: string;
  /**
   * T-21/PR5: cierre cuando la DUEÑA acepta el pedido (análogo a `captured`,
   * pero sin fecha/agenda). Antes del PR5 este texto se usaba apenas el
   * cliente decía "sí" — ahora se envía recién cuando la dueña aprueba.
   */
  pedidoConfirmado?: string;
  /** T-21/PR5: lo que se le dice al cliente cuando la dueña RECHAZA el pedido. Variables: {{nombre}}. */
  pedidoRechazado?: string;
  /**
   * T-21: recordatorio del pedido vigente, análogo a `citaVigente` pero para
   * un pedido ya confirmado (sin fecha que mencionar). Desde el PR5 es en la
   * práctica inalcanzable en el camino normal (un pedido "pagado" muere de
   * una, ver `pedido-lifecycle.ts`) — queda como red de seguridad.
   */
  pedidoVigente?: string;
  /**
   * T-24.4: se le dice al cliente en vez de `esperandoAprobacion` cuando el
   * negocio tiene `pagos.requiereComprobante` — acá todavía no se avisó a la
   * dueña, se espera que el cliente pague y mande la foto del comprobante.
   * Nunca debe sonar a confirmación (§1.6): el motor le antepone el detalle
   * del carrito y el total, este texto es solo el pedido de la foto.
   */
  pedirComprobante?: string;
}

/**
 * Toda la personalización de un negocio. Es SOLO datos: el comportamiento lo
 * pone el motor genérico. Para un negocio nuevo se crea uno de estos sin tocar
 * `core/`.
 */
export interface BusinessConfig {
  /** Identificador en kebab-case (p. ej. "estetica-bella"). */
  slug: string;
  /** Nombre comercial del negocio. */
  name: string;
  /**
   * Rubro en lenguaje natural (p. ej. "restaurante", "estética y belleza").
   * Se le pasa a la IA en modo agente para que actúe con el criterio de ese
   * rubro. Puramente informativo: no cambia el comportamiento del motor.
   */
  rubro?: string;
  /** Código de moneda (p. ej. "COP"). */
  currency: string;
  /**
   * T-163: otras monedas en que el negocio acepta pagos (además de
   * `currency`). Cada producto pone su precio en ellas en `Service.preciosMoneda`.
   */
  monedasExtra?: string[];
  /**
   * T-177: la tasa del día que pone la dueña: cuánto vale 1 US$ en la moneda
   * principal. Con ella, el precio principal de los productos que tienen
   * precio en dólares se calcula solo (ver `core/catalogo/tasa.ts`).
   */
  tasaDolar?: number;
  /**
   * T-154: lo que el negocio le pide al cliente después de aprobar el pago
   * (p. ej. el nombre del perfil y un código de 4 dígitos de una cuenta de
   * streaming). `etiqueta` es como lo ve la dueña en su aviso.
   */
  datosPostPago?: DatoPostPago[];
  /**
   * T-175: la moneda principal del negocio cuando esta config es la de
   * `configDePago` (precios en otra moneda). Solo vive en memoria, nunca se
   * guarda: sirve para escribir "$ 1 COP" en un negocio en bolívares.
   */
  monedaDelNegocio?: string;
  /** Locale para formatear precios (p. ej. "es-CO"). */
  locale?: string;
  /** Catálogo de servicios. */
  services: Service[];
  /**
   * Forma del catálogo de este rubro (T-21): etiquetas, camino por defecto de
   * los ítems y qué campos mostrar. Sin esto, todo se comporta como antes.
   */
  catalogo?: CatalogoConfig;
  /** Plantillas de mensajes. */
  messages: MessageTemplates;
  /** Configuración de seguimientos (2h / 1d / 3d). */
  followUps: FollowUpConfig[];
  /** Link de agenda opcional (Calendly, Google Calendar…). */
  bookingUrl?: string;
  /** Zona horaria IANA del negocio (p. ej. "America/Bogota"). Default America/Bogota. */
  timezone?: string;
  /** Dirección física del negocio (visible en Configuración del portal). */
  direccion?: string;
  /** Si es `false`, el bot está en pausa y no responde mensajes. Default `true`. */
  botActivo?: boolean;
  /**
   * T-240: cuántos minutos sin que la dueña escriba desde la app WhatsApp
   * Business hasta que el asistente retoma ese chat (15, 30, 60, 120 o 720).
   * Default 60. Ver `engine/relevo.ts`.
   */
  relevoMinutos?: number;
  /** Horarios de atención (los usa el bot y la sección Citas del portal). */
  horarios?: DiaAtencion[];
  /** Cerebro del bot: IA (knowledge) + reglas rápidas + fallback/derivación. */
  ai?: BotAIConfig;
  /** Modalidad de entrega opcional (retirar / comer en el local, etc.). */
  pedidos?: PedidosConfig;
  /**
   * T-106: seguimiento automático de pedidos que quedaron a medias (ver
   * `engine/seguimientos.ts`). Apagado si no está o `activo` es false.
   * `primero` y `segundo` reemplazan los textos por defecto; admiten
   * `{{nombre}}` y `{{pedido}}`.
   */
  /**
   * Resumen del día por WhatsApp a la dueña al cierre: cuánto vendió, lo más
   * pedido y lo que espera su respuesta. Apagado por defecto.
   */
  resumenDiario?: { activo: boolean };
  seguimientos?: {
    activo: boolean;
    primero?: string;
    segundo?: string;
    /** T-113: minutos hasta el primero (30, 60, 120, 240). Default 120. */
    primeroMinutos?: number;
    /** T-113: minutos hasta el segundo (480…1380), o 0 para no mandarlo. Default 1200. */
    segundoMinutos?: number;
    /** T-113: días (0 = domingo … 6 = sábado) en que no se escribe. */
    diasSinEnvio?: number[];
  };
  /**
   * WhatsApp personal de la dueña/o (E.164, ej. "573001234567"). Si está
   * configurado, el bot le avisa por WhatsApp cuando se confirma una cita o
   * pedido (usa el mismo número de WhatsApp Business del negocio para enviar).
   */
  notifyPhoneNumber?: string;
  /**
   * T-39: cuánto le llega a la dueña por WhatsApp. "cada_pedido" (default):
   * un aviso con botones por pedido. "resumen": a lo sumo un mensaje cada
   * `cadaMinutos` con cuántos pedidos esperan, y el detalle en el panel —
   * salvo un comprobante con señal de riesgo alta, que avisa en el acto.
   */
  avisos?: {
    modo: "cada_pedido" | "resumen";
    cadaMinutos?: number;
  };
  /** Confirmación de pago (T-24.4) — Nivel 1 del plan de pagos, ver `docs/15-plan-vision-tienda.md` §1.6. */
  pagos?: PagosConfig;
  /** Persona del bot por canal. Si un canal no está, se omite la IA para ese canal. */
  personas?: Partial<Record<Channel, PersonaConfig>>;
  /** Almacenamiento propio del negocio (multi-tenant). Sin esto cae a JSON local. */
  storage?: {
    /** ID de la planilla de Google Sheets de este negocio. */
    spreadsheetId?: string;
    /** ID del Google Calendar del negocio (su email o un id @group.calendar.google.com). */
    calendarId?: string;
  };
  /**
   * T-121: catálogo en PDF que el bot puede mandar por WhatsApp. `url` es
   * PÚBLICA a propósito (Meta descarga el archivo desde ahí, sin
   * credenciales); `nombreArchivo` es lo que ve el cliente en el chat.
   * Con `enviarAlSaludar` sale solo en el primer mensaje del cliente; sin
   * él, igual se manda cuando el cliente pide "el catálogo".
   */
  catalogoPdf?: { url: string; nombreArchivo: string; enviarAlSaludar: boolean };
  /**
   * T-117: el catálogo como estaba antes de la última importación masiva,
   * para el botón "Deshacer". Solo el último; lo borra deshacer o un nuevo
   * respaldo lo reemplaza.
   */
  respaldoCatalogo?: {
    fecha: string;
    services: Service[];
    motivo?: "importacion" | "eliminacion";
    /** T-224: las unidades que había antes de importar (clave → unidades), para que "Deshacer" las devuelva. */
    unidades?: Record<string, number>;
  };
}

/** Evento de calendario normalizado, independiente del proveedor (Google, etc.). */
export interface CalendarEvent {
  /** Título visible del evento (p. ej. "Limpieza facial - Laura"). */
  summary: string;
  /** Detalle opcional (texto original de la fecha, contacto, etc.). */
  description?: string;
  /** Inicio en ISO 8601 con offset (p. ej. "2026-06-30T15:00:00-05:00"). */
  startISO: string;
  /** Fin en ISO 8601 (inicio + duración del servicio). */
  endISO: string;
  /** Zona horaria IANA del evento (p. ej. "America/Bogota"). */
  timezone: string;
}

/** Mensaje entrante ya normalizado (independiente de la plataforma). */
export interface IncomingMessage {
  channel: Channel;
  /** Negocio ya resuelto (por el registry) a partir del identificador de plataforma. */
  businessSlug: string;
  /** Identificador del contacto (número de teléfono / id de la plataforma). */
  from: string;
  /** Texto del mensaje del cliente. */
  text: string;
  /** Marca de tiempo ISO 8601 del mensaje. */
  timestamp: string;
  /** Nombre de perfil del contacto, si la plataforma lo provee. */
  contactName?: string;
  /**
   * Presente si el mensaje trae una foto (T-23.5). `text` ya trae el caption
   * (o "" si no vino uno) — este campo es solo lo que hace falta para
   * descargarla: nunca se guarda la imagen en sí, solo se procesa en memoria.
   */
  image?: { mediaId: string; mimeType: string };
  /**
   * T-46: presente si el mensaje es una nota de voz. Llega con `text` vacío;
   * `handleIncoming` la transcribe y sigue como si el cliente la hubiera
   * escrito. Igual que la imagen, el audio nunca se guarda.
   */
  audio?: { mediaId: string; mimeType: string };
  /**
   * T-31: id del botón que se tocó, si el mensaje es la respuesta a un botón
   * (`text` trae el título visible). Es lo que permite que la dueña apruebe
   * UN pedido concreto sin escribir su número.
   */
  botonId?: string;
  /**
   * T-203: id del mensaje que el cliente está citando (en WhatsApp,
   * `context.id`). Si es una foto de producto que mandó el asistente, se
   * busca en el historial de qué producto era ("talla 12 de esta").
   */
  respondeA?: string;
  /**
   * T-120: de qué anuncio o publicación viene el cliente, si el canal lo
   * informa (en WhatsApp, el `referral` de un Click-to-WhatsApp). Solo viene
   * en el mensaje que abrió el chat desde el anuncio: por eso `Lead.origen`
   * se guarda la primera vez y no se pisa después.
   */
  origen?: OrigenContacto;
}

/**
 * T-120: anuncio o publicación que trajo al cliente. Todos los campos menos
 * `tipo` son opcionales: Meta no garantiza ninguno (un anuncio sin título,
 * uno lanzado desde Estados), y el bot no debe descartar el mensaje por eso.
 */
export interface OrigenContacto {
  tipo: "anuncio" | "publicacion";
  id?: string;
  titulo?: string;
  texto?: string;
  url?: string;
}

/** Mensaje saliente normalizado que un canal debe entregar. */
export interface OutgoingMessage {
  /** Destinatario (mismo identificador que `IncomingMessage.from`). */
  to: string;
  /** Texto a enviar. */
  text: string;
  /** Opciones de menú / respuestas rápidas, si aplica. */
  options?: string[];
  /**
   * T-25: valores para la plantilla de respaldo, en el orden de sus variables
   * ({{1}}, {{2}}...). Solo se usan si el canal NO puede entregar `text` tal
   * cual — en WhatsApp, cuando pasaron más de 24h desde el último mensaje del
   * destinatario y Meta solo acepta plantillas aprobadas.
   *
   * El core llena los datos pero nunca nombra una plantilla concreta: qué
   * plantilla existe y cómo se envía es cosa del adaptador de canal (ver
   * `channels/whatsapp/send.ts`). Un canal sin esta limitación lo ignora.
   */
  plantillaParams?: string[];
  /**
   * T-212: QUÉ plantilla corresponde cuando hace falta (el canal decide cuál
   * es su nombre en Meta): "aprobacion" = pedido con Aprobar/Rechazar (T-25,
   * 3 parámetros); "aviso" = cualquier otro aviso a la dueña (2 parámetros:
   * negocio y resumen). Sin declarar = "aprobacion", como antes de T-212.
   */
  plantilla?: "aprobacion" | "aviso";
  /**
   * T-31: botones de respuesta (WhatsApp admite hasta 3, con títulos de hasta
   * 20 caracteres). El `id` vuelve en `IncomingMessage.botonId` cuando se
   * toca. Un canal sin botones manda solo `text`, que siempre trae también la
   * instrucción escrita equivalente.
   */
  botones?: { id: string; titulo: string }[];
  /**
   * T-45: URL pública de una imagen a mandar (el QR de pago). `text` va como
   * pie de foto. Un canal sin imágenes manda solo `text`.
   */
  imagenUrl?: string;
  /**
   * T-203: el producto de esta foto (id del catálogo). Sirve para saber de
   * qué producto habla el cliente si responde citando la foto (parte 4).
   */
  servicioFoto?: string;
  /**
   * T-121: archivo a mandar como documento (el catálogo en PDF), con URL
   * pública y el nombre que ve el cliente. `text` va como pie. Un canal sin
   * documentos manda solo `text`.
   */
  documento?: { url: string; nombreArchivo: string };
}

/** Un interesado registrado por el sistema. */
export interface Lead {
  id: string;
  businessSlug: string;
  channel: Channel;
  /** Identificador del contacto (teléfono / id). */
  contact: string;
  name?: string;
  /** Servicio de interés (`Service.id`). */
  serviceId?: string;
  /** Fecha tentativa indicada por el cliente (texto libre). */
  tentativeDate?: string;
  /** Modalidad elegida cuando `config.pedidos.enabled` (texto de la opción). */
  entrega?: string;
  /** T-36: dirección de entrega, solo si la modalidad es a domicilio. */
  direccion?: string;
  /**
   * Carrito de un pedido (T-21): ítems y cantidades. Solo lo usan los ítems
   * de modo "pedido" — un ítem de cita nunca lo toca, sigue viviendo en
   * `serviceId`/`tentativeDate`. Que este array tenga contenido es, en la
   * práctica, la señal de "esta conversación es un pedido, no una cita" (ver
   * `engine/flows/pedido.ts`).
   */
  items?: CartItem[];
  /**
   * Cuántos mensajes SEGUIDOS se fue del tema del negocio (modo agente). Se
   * resetea a 0 apenas vuelve a hablar del negocio; al llegar al límite, el
   * bot cierra la charla con amabilidad y reinicia.
   */
  offTopicCount?: number;
  state: LeadState;
  stage: ConversationStage;
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601. */
  updatedAt: string;
  /** ISO 8601 del último mensaje entrante del cliente (base para seguimientos). */
  lastInboundAt: string;
  /**
   * ISO 8601 de la cita/pedido resuelto por la IA a partir de `tentativeDate`
   * (T-20). `undefined` si nunca se pudo resolver una fecha exacta (negocio
   * sin IA, o fecha ambigua tipo "cuando puedas") — en ese caso el cierre
   * automático de la cita usa `confirmedAt` en su lugar (ver
   * `appointment-lifecycle.ts`).
   */
  appointmentAt?: string;
  /**
   * ISO 8601 de cuándo se confirmó la cita/pedido (T-20). Distinto de
   * `updatedAt`, que se sobreescribe en cada mensaje: este es el que permite
   * medir "hace cuánto se confirmó" para cerrar solas las citas sin fecha
   * exacta.
   */
  confirmedAt?: string;
  /** Umbrales de seguimiento ya enviados (para no repetir). */
  followUpsSent: FollowUpThreshold[];
  /**
   * T-106: el cliente pidió que no le escriban más ("no me escriban"). No
   * vuelve a recibir seguimientos automáticos; si él escribe, se le atiende
   * igual.
   */
  noContactar?: boolean;
  /**
   * T-155: cuándo pidió hablar con una persona. Mientras no pasen
   * `HORAS_ATENCION_HUMANA`, el asistente no le responde (le escribe la
   * dueña). La dueña lo reactiva antes desde Conversaciones.
   */
  atencionHumanaDesde?: string;
  /**
   * T-240: fin de una pausa corta, la que pone la dueña al escribirle desde la
   * app WhatsApp Business (coexistencia). Sin esto, la pausa es la larga de
   * 12 horas. Ver `finDeLaPausa` en `engine/atencion-humana.ts`.
   */
  atencionHumanaHasta?: string;
  /**
   * T-164: en qué moneda paga el pedido en curso (solo en negocios con varias
   * monedas). `null` = se borró al terminar el pedido: así el siguiente
   * vuelve a preguntar (ver el adaptador de Supabase).
   */
  monedaPago?: string | null;
  /**
   * T-154: los datos que el negocio pide después de aprobar el pago (perfil,
   * código…), con las respuestas que lleva el cliente. `desde` es cuándo se
   * aprobó: pasadas 48 h ya no se espera la respuesta. `null` = se cortó
   * ("empezar de nuevo"), para que el adaptador lo borre en la base.
   */
  datosPostPago?: { pedido?: number; desde: string; respuestas: string[]; preguntas?: PreguntaPostPago[] } | null;
  notes?: string;
  /**
   * T-120: el primer anuncio/publicación por el que llegó. No lo borra el
   * "empezar de nuevo" ni el reinicio por inactividad: sirve para contar qué
   * anuncio trae clientes, no para la conversación en curso.
   */
  origen?: OrigenContacto;
}

/** Un turno en el historial de conversación (para memoria de sesión). */
export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  /**
   * T-203: este turno es una foto de producto que mandó el asistente: el id
   * del mensaje en la plataforma (el `wamid` de WhatsApp) y el producto. Si
   * el cliente responde citando la foto, así se sabe de qué producto habla.
   */
  fotoId?: string;
  servicioFoto?: string;
  /**
   * T-240: lo escribió la dueña desde la app WhatsApp Business (coexistencia),
   * no el asistente. La IA lo ve como dicho por una persona del negocio: lo
   * que ella prometió vale y no se contradice.
   */
  autor?: "duena";
}

/** Memoria de sesión de un contacto (historial de los últimos N mensajes). */
export interface SessionMemory {
  contact: string;
  businessSlug: string;
  channel: Channel;
  history: ConversationTurn[];
  updatedAt: string;
}

/** Un seguimiento pendiente calculado por el motor (el envío real es fase 2). */
export interface FollowUp {
  leadId: string;
  contact: string;
  businessSlug: string;
  threshold: FollowUpThreshold;
  /** Mensaje ya renderizado, listo para enviar. */
  message: string;
  /** Cuándo correspondía enviarlo (ISO 8601). */
  dueAt: string;
}
