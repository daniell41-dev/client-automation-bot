/**
 * Pedidos (T-30, ADR-004): cada venta confirmada por el cliente es una fila
 * propia, con número corto por negocio, en vez de vivir adentro del lead.
 *
 * El número (`numero`) lo asigna el almacenamiento, no quien llama: tiene
 * que ser único y correlativo por negocio aunque entren dos pedidos en el
 * mismo instante, y eso solo se garantiza en la base (ver migración 0015).
 */

export type EstadoPedido =
  | "esperando_pago"
  | "por_verificar"
  | "aprobado"
  | "listo"
  | "entregado"
  | "rechazado"
  | "vencido";

/**
 * T-67: devolución de la plata de un pedido rechazado. `pidiendo_cuenta`: se
 * le preguntó al cliente a qué cuenta; `pendiente`: la dio y falta que la
 * dueña transfiera; `devuelta`: la dueña marcó que ya devolvió.
 */
export type EstadoDevolucion = "pidiendo_cuenta" | "pendiente" | "devuelta";

export interface Devolucion {
  estado: EstadoDevolucion;
  /** Lo que escribió el cliente (banco, número, titular), tal cual. */
  cuenta?: string;
  devueltaEn?: string;
}

/**
 * Una línea del pedido, con nombre y precio COPIADOS del catálogo al momento
 * de pedir: si la dueña cambia el precio mañana, el pedido de hoy tiene que
 * seguir diciendo lo que el cliente aceptó pagar.
 */
export interface ItemPedido {
  serviceId: string;
  /** Con la talla incluida (T-104): "Jean clásico Ref 102 · Talla 30". */
  nombre: string;
  cantidad: number;
  precioUnitario: number;
  /** T-104: la opción elegida (talla, color…), si el producto tiene. */
  variante?: string;
  /** T-105: lo que el cliente pidió cambiar ("sin arroz"). */
  nota?: string;
}

export interface NuevoPedido {
  /** UUID del negocio en Supabase, o su slug en el fallback JSON local. */
  negocio: string;
  leadId: string;
  /** Mismo identificador que `Lead.contact` (el WhatsApp del cliente). */
  contacto: string;
  cliente?: string;
  items: ItemPedido[];
  total: number;
  moneda: string;
  modalidad?: string;
  direccion?: string;
  estado: EstadoPedido;
  /**
   * T-32: si este pedido descontó stock al crearse. Con Wompi el descuento
   * recién ocurre cuando la pasarela confirma, así que un pedido de Wompi
   * pendiente no tiene nada que devolver.
   */
  stockReservado?: boolean;
}

export interface Pedido extends NuevoPedido {
  id: string;
  /** Correlativo por negocio (#1, #2, …) — lo que ven la dueña y el cliente. */
  numero: number;
  /** T-37: se genera al aprobar. */
  codigoRetiro?: string;
  /** T-31: el comprobante que respalda este pedido, si lo hay. */
  comprobanteId?: string;
  /**
   * T-66: cuánto dicen los comprobantes que ya se pagó (suma de todos los de
   * este pedido). Es lo que el CLIENTE declara con sus fotos, no plata
   * verificada: sirve para calcular cuánto falta y cuánto devolver si se
   * rechaza, nunca para aprobar solo.
   */
  montoPagado?: number;
  /** T-67: solo en pedidos rechazados con comprobante. */
  devolucion?: Devolucion;
  creadoEn: string;
  actualizadoEn: string;
}

export interface PedidoRepository {
  /** Inserta el pedido asignándole el siguiente número del negocio. */
  crear(pedido: NuevoPedido): Promise<Pedido>;

  /**
   * Cambia el estado. La validez de la transición la decide quien llama
   * (`pedido-estado.ts`); el repositorio solo persiste.
   */
  actualizarEstado(id: string, estado: EstadoPedido): Promise<void>;

  /**
   * El pedido más reciente del lead que todavía no se cerró, o `null`. Un
   * cliente tiene a lo sumo un pedido abierto a la vez: confirmar uno nuevo
   * solo es posible después de que el anterior se cerró.
   */
  abiertoDeLead(leadId: string): Promise<Pedido | null>;

  /**
   * T-238: los últimos pedidos del lead (en cualquier estado), del más nuevo
   * al más viejo. El lead conserva su id entre conversaciones, así que esto
   * es lo que el cliente le compró al negocio (ver `compras-anteriores.ts`).
   */
  ultimosDeLead(leadId: string, limite: number): Promise<Pedido[]>;

  /** T-31: un pedido por id (el que viaja en el botón del aviso), o `null`. */
  obtener(id: string): Promise<Pedido | null>;

  /** T-31: un pedido por su número corto dentro del negocio ("SÍ 12"), o `null`. */
  porNumero(negocio: string, numero: number): Promise<Pedido | null>;

  /** T-31: los pedidos del negocio que esperan una decisión, del más viejo al más nuevo. */
  pendientesDeDecision(negocio: string): Promise<Pedido[]>;

  /** T-31: asocia el comprobante que respalda el pedido. */
  vincularComprobante(id: string, comprobanteId: string): Promise<void>;

  /** T-66: guarda la suma de lo pagado según los comprobantes del pedido. */
  registrarPago(id: string, montoPagado: number): Promise<void>;

  /**
   * T-166: el cliente pagó en otra de las monedas del negocio: el pedido
   * pasa a esa moneda, con los precios que la dueña puso en ella.
   */
  cambiarMoneda(id: string, cambio: Pick<Pedido, "moneda" | "total" | "items">): Promise<void>;

  /** T-67: se le preguntó al cliente a qué cuenta devolverle. */
  pedirCuentaDevolucion(id: string): Promise<void>;

  /** T-67: el pedido del lead que está esperando que el cliente mande su cuenta, o `null`. */
  esperandoCuentaDeLead(leadId: string): Promise<Pedido | null>;

  /** T-67: el cliente mandó la cuenta; queda pendiente de que la dueña transfiera. */
  guardarCuentaDevolucion(id: string, cuenta: string): Promise<void>;

  /** T-67: la dueña marcó que ya devolvió. */
  marcarDevuelto(id: string, cuandoISO: string): Promise<void>;

  /** T-37: guarda el código de retiro que se le dio al cliente al aprobar. */
  asignarCodigoRetiro(id: string, codigo: string): Promise<void>;

  /**
   * T-39: ¿toca mandarle un resumen a la dueña? `true` si no se mandó
   * ninguno en los últimos `minutos` (y lo deja marcado como mandado ahora).
   * Atómico en la base: dos pedidos simultáneos no mandan dos resúmenes.
   */
  reclamarAvisoResumen(negocio: string, minutos: number): Promise<boolean>;
}
