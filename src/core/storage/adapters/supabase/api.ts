/**
 * Acceso a Supabase para el bot, detrás de una interfaz angosta.
 *
 * Igual que `SheetsApi` en adapters/google: los repositorios dependen de
 * `SupabaseDb` (operaciones concretas), no del query builder de supabase-js,
 * para poder testearlos con un fake en memoria sin red.
 *
 * Usa la SERVICE ROLE key (el webhook no tiene sesión de usuario); RLS
 * protege el acceso web, no este camino.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import type { PreguntaPostPago } from "@/core/types";

/** Fila de la tabla `leads` (snake_case, como en la migración). */
export interface LeadRow {
  id: string;
  business_slug: string;
  channel: string;
  contact: string;
  name: string | null;
  service_id: string | null;
  tentative_date: string | null;
  state: string;
  stage: string;
  created_at: string;
  updated_at: string;
  last_inbound_at: string;
  follow_ups_sent: string[];
  notes: string | null;
  /** ISO de la cita/pedido resuelta a fecha exacta (T-20). Ver `Lead.appointmentAt`. */
  appointment_at?: string | null;
  /** ISO de cuándo se confirmó la cita/pedido (T-20). Ver `Lead.confirmedAt`. */
  confirmed_at?: string | null;
  /** Carrito de un pedido en curso (T-21, migración 0009). Ver `Lead.items`. */
  items?: { serviceId: string; cantidad: number }[] | null;
  /** T-36 (migración 0017): modalidad elegida y dirección de entrega. */
  entrega?: string | null;
  direccion?: string | null;
  /** T-120 (migración 0030): anuncio que trajo al cliente. Ver `Lead.origen`. */
  origen?: unknown;
  /** T-106 (migración 0027): el cliente pidió que no le escriban más. */
  no_contactar?: boolean | null;
  /** T-155 (migración 0033). */
  atencion_humana_desde?: string | null;
  /** T-240 (migración 0042): fin de la pausa corta de cuando la dueña escribe desde la app. */
  atencion_humana_hasta?: string | null;
  /** T-164 (migración 0035). */
  moneda_pago?: string | null;
  /** T-154 (migración 0037). */
  datos_post_pago?: { pedido?: number; desde: string; respuestas: string[]; preguntas?: PreguntaPostPago[] } | null;
  /**
   * FK de conveniencia a `negocios.id` (T-08): `business_slug` sigue siendo
   * lo que usan el motor y las políticas de RLS. `null`/ausente cuando el
   * negocio vive solo en el registry estático de código (sin fila en
   * `negocios`) — ver el comentario de la migración 0006.
   */
  negocio_id?: string | null;
}

/** T-237: fila de `turnos_ia` (migración 0041) al insertarla. */
export interface TurnoRow {
  negocio_id: string;
  contacto: string;
  canal: string;
  mensaje: string;
  respuesta: string;
  modo: "agente" | "guiado";
  motivo_fallback: string | null;
  modelo: string | null;
  acciones: string[];
  bloqueos: string[];
  reemplazada: boolean;
  llamadas: number;
  tokens_in: number;
  tokens_out: number;
  ms: number;
}

/** Fila de la tabla `sesiones`. */
export interface SessionRow {
  business_slug: string;
  contact: string;
  channel: string;
  history: unknown[];
  updated_at: string;
  /** Igual criterio que `LeadRow.negocio_id` — ver ese comentario. */
  negocio_id?: string | null;
}

/** Fila de la tabla `negocios` (lo que necesita el resolver del bot). */
export interface NegocioRow {
  /**
   * UUID de la fila. Opcional en el tipo (no en la tabla real) para no
   * obligar a cada fixture de test a inventarlo — `resolve.ts` lo necesita
   * para atribuir el consumo de IA (T-07) a un negocio concreto en `uso_ia`.
   */
  id?: string;
  slug: string;
  config: unknown;
  whatsapp_phone_number_id: string | null;
  es_demo: boolean;
  /** T-147: el plan del negocio (migración 0032), para su tope de IA. */
  plan?: string | null;
}

/** Fila de la tabla `comprobantes` (T-24.1, migración 0013). */
export interface ComprobanteRow {
  id: string;
  negocio_id: string;
  lead_id?: string | null;
  referencia?: string | null;
  monto?: number | null;
  moneda?: string | null;
  banco?: string | null;
  fecha_comprobante?: string | null;
  estado: "pendiente" | "aprobado" | "rechazado";
  señales?: unknown;
  /** T-38b (migración 0018): ruta de la foto en el bucket privado `comprobantes`. */
  imagen_path?: string | null;
  created_at: string;
}

/** T-67: columnas de la devolución que se cambian juntas. */
export interface CambiosDevolucion {
  devolucion_estado: "pidiendo_cuenta" | "pendiente" | "devuelta";
  devolucion_cuenta?: string;
  devuelta_at?: string;
}

/** Fila de la tabla `pedidos` (T-30, migración 0015). */
export interface PedidoRow {
  id: string;
  negocio_id: string;
  numero: number;
  lead_id: string | null;
  contacto: string;
  cliente: string | null;
  items: unknown;
  total: number;
  moneda: string;
  modalidad: string | null;
  direccion: string | null;
  estado: string;
  codigo_retiro: string | null;
  comprobante_id: string | null;
  /** T-32: si este pedido descontó stock (migración 0016). */
  stock_reservado?: boolean;
  /** T-66: suma de lo que dicen los comprobantes (migración 0024). */
  monto_pagado?: number | null;
  /** T-67 (migración 0025) */
  devolucion_estado?: string | null;
  devolucion_cuenta?: string | null;
  devuelta_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** Operaciones mínimas sobre la base que necesitan los adaptadores del bot. */
export interface SupabaseDb {
  selectLeadByContact(businessSlug: string, contact: string): Promise<LeadRow | null>;
  selectLeadById(id: string): Promise<LeadRow | null>;
  upsertLead(row: LeadRow): Promise<void>;
  listLeads(businessSlug?: string): Promise<LeadRow[]>;
  selectSession(businessSlug: string, contact: string, channel: string): Promise<SessionRow | null>;
  upsertSession(row: SessionRow): Promise<void>;
  selectNegocioBySlug(slug: string): Promise<NegocioRow | null>;
  selectNegocioByPhoneNumberId(id: string): Promise<NegocioRow | null>;
  /** T-106: los negocios con WhatsApp conectado (los únicos a los que el cron les puede mandar seguimientos). */
  listNegociosConWhatsapp(): Promise<NegocioRow[]>;
  /**
   * Resumen del día: reclama el envío de HOY para un negocio. `true` la
   * primera vez, `false` si ya se mandó (migración 0028, mismo patrón atómico
   * que `claimMessage`).
   */
  reclamarResumenDiario(negocioId: string, fecha: string): Promise<boolean>;
  /** Pedidos de un negocio creados desde un instante (para las ventas del día). */
  selectPedidosDesde(negocioId: string, desde: string): Promise<PedidoRow[]>;
  /**
   * Reclama un `message.id` de WhatsApp. `true` la primera vez, `false` si ya
   * estaba reclamado. Atómico vía la restricción `unique` de la tabla
   * `mensajes_procesados` (migración 0004): el INSERT gana o pierde la
   * carrera, nunca hay una ventana de "leer y después escribir".
   */
  claimMessage(messageId: string): Promise<boolean>;
  /**
   * Suma un delta de consumo de IA a la fila del día para
   * (negocio_id, proveedor) — ver migración 0005. Atómico vía la función
   * `registrar_uso_ia` (upsert con incremento en la base), no leer-sumar-
   * escribir desde acá: dos llamadas concurrentes del mismo negocio no
   * pueden pisarse el contador.
   */
  recordAiUsage(entry: {
    negocioId: string;
    proveedor: string;
    llamadas?: number;
    tokensIn?: number;
    tokensOut?: number;
    fallbacks?: number;
    /** T-23.5: cuántas de esas llamadas fueron `describeImage` (migración 0012). */
    imagenes?: number;
  }): Promise<void>;
  /**
   * T-147: consultas a la IA del negocio desde `desde` ("2026-12-01"),
   * sumando todos los proveedores. Es lo que se compara contra el tope del plan.
   */
  sumarLlamadasIa(negocioId: string, desde: string): Promise<number>;
  /**
   * T-43: suma un delta a los contadores de WhatsApp del mes del negocio
   * (migración 0021). Atómico en la base por el mismo motivo que
   * `recordAiUsage`: dos mensajes simultáneos no se pisan el contador.
   */
  recordWhatsAppUsage(entry: {
    negocioId: string;
    recibidos?: number;
    enviados?: number;
    plantillas?: number;
  }): Promise<void>;
  /**
   * Fija (reemplaza) el stock de un producto — ver migración 0010. Lo llama
   * el portal al guardar el catálogo, para cada ítem con `stock` declarado.
   */
  setStock(negocioId: string, serviceId: string, stock: number): Promise<void>;
  /** T-190: stock actual de varias claves de `inventario` (las que no tienen fila no vienen). */
  selectStock(negocioId: string, serviceIds: string[]): Promise<Record<string, number>>;
  /** T-224: fija varias claves en una transacción (`fijar_stock_lote`). */
  setStockLote(negocioId: string, filas: { serviceId: string; stock: number }[]): Promise<void>;
  /**
   * Descuenta atómicamente TODO un carrito, o nada si algún producto no
   * alcanza — vía `descontar_stock_carrito` (bloquea las filas involucradas
   * por el resto de la transacción, ver el comentario de la migración 0010).
   */
  decrementStockCarrito(
    negocioId: string,
    items: { serviceId: string; cantidad: number }[],
  ): Promise<{
    ok: boolean;
    faltantes?: string[];
    restante?: { serviceId: string; stock: number }[];
  }>;
  /**
   * Marca la alerta de stock bajo de HOY para (negocio, producto) — ver
   * migración 0011. `true` la primera vez del día, `false` si ya se había
   * marcado.
   */
  markLowStockAlert(negocioId: string, serviceId: string): Promise<boolean>;
  /** T-32: devuelve unidades vía `devolver_stock_carrito` (migración 0016). */
  returnStockCarrito(negocioId: string, items: { serviceId: string; cantidad: number }[]): Promise<void>;
  /**
   * Inserta un comprobante nuevo (T-24.1, migración 0013). Lanza — nunca
   * devuelve un booleano de "ok/no ok" — si `referencia` ya se usó en este
   * negocio (`comprobantes_ref_unica`), para que quien llama decida
   * explícitamente qué decirle al cliente/dueña ante el rechazo.
   */
  insertComprobante(row: {
    negocioId: string;
    leadId?: string;
    referencia?: string;
    monto?: number;
    moneda?: string;
    banco?: string;
    fechaComprobante?: string;
    señales?: unknown;
  }): Promise<ComprobanteRow>;
  /** Todos los comprobantes de un negocio (T-24.4), para el motor de señales. */
  listComprobantes(negocioId: string): Promise<ComprobanteRow[]>;
  /**
   * Llaves de Wompi del negocio (T-24.5). Consulta ANGOSTA a propósito —
   * nunca se pide junto con el resto de columnas de `negocios`, para que
   * quede claro en el propio código que estos tres valores no viajan por
   * ningún lado que el portal pueda leer. `null` si el negocio no tiene
   * Wompi configurado.
   */
  selectWompiCredentials(negocioId: string): Promise<{
    publicKey: string;
    integritySecret: string;
    eventsSecret: string;
  } | null>;
  /**
   * Crea un pedido con el siguiente número del negocio (T-30). Va por la
   * función `crear_pedido` (0015) y no por un insert directo: el número se
   * asigna en la misma transacción, así dos pedidos simultáneos nunca
   * reciben el mismo.
   */
  insertPedido(row: {
    negocioId: string;
    leadId: string;
    contacto: string;
    cliente?: string;
    items: unknown;
    total: number;
    moneda: string;
    modalidad?: string;
    direccion?: string;
    estado: string;
    stockReservado?: boolean;
  }): Promise<PedidoRow>;
  updatePedidoEstado(id: string, estado: string): Promise<void>;
  /** Pedidos del lead que no están en `estados_cerrados`, el más reciente primero. */
  selectPedidosAbiertosDeLead(leadId: string, estadosCerrados: string[]): Promise<PedidoRow[]>;
  /** T-238: los últimos pedidos del lead, del más nuevo al más viejo (usa el índice `pedidos_lead`). */
  selectUltimosPedidosDeLead(leadId: string, limite: number): Promise<PedidoRow[]>;
  /** T-31 */
  selectPedidoById(id: string): Promise<PedidoRow | null>;
  selectPedidoPorNumero(negocioId: string, numero: number): Promise<PedidoRow | null>;
  /** Pedidos del negocio en alguno de `estados`, por número ascendente. */
  selectPedidosPorEstado(negocioId: string, estados: string[]): Promise<PedidoRow[]>;
  updatePedidoComprobante(id: string, comprobanteId: string): Promise<void>;
  /** T-37 */
  updatePedidoCodigoRetiro(id: string, codigo: string): Promise<void>;
  /** T-66 (migración 0024) */
  updatePedidoMontoPagado(id: string, montoPagado: number): Promise<void>;
  /** T-166: el pedido pasa a la moneda en que pagó el cliente (columnas de 0015, sin migración). */
  updatePedidoMoneda(id: string, cambio: { moneda: string; total: number; items: unknown }): Promise<void>;
  /** T-67 (migración 0025) */
  updatePedidoDevolucion(id: string, cambios: CambiosDevolucion): Promise<void>;
  /** T-67: el pedido más nuevo del lead que espera la cuenta de devolución, o `null`. */
  selectPedidoEsperandoCuenta(leadId: string): Promise<PedidoRow | null>;
  /** T-59: anota cuándo escribió la dueña (migración 0023). */
  updateDuenaEscribio(negocioId: string, cuandoISO: string): Promise<void>;
  /** T-59: última vez que escribió la dueña, o `null`. */
  selectDuenaEscribio(negocioId: string): Promise<string | null>;
  /** T-199b: una pregunta que el asistente no supo responder (migración 0039). */
  insertPregunta(row: { negocio_id: string; contacto: string; cliente: string | null; pregunta: string }): Promise<void>;
  /** T-237: un turno del asistente (migración 0041). */
  insertTurno(row: TurnoRow): Promise<void>;
  /** T-237: borra los turnos anteriores a esa fecha (los 30 días de retención). */
  deleteTurnosAntesDe(iso: string): Promise<void>;
  /** T-39: vía `reclamar_aviso_resumen` (migración 0020). */
  claimAvisoResumen(negocioId: string, minutos: number): Promise<boolean>;
  updateComprobanteEstado(id: string, estado: string): Promise<void>;
  /** T-38b: sube la foto al bucket privado `comprobantes` y guarda su ruta. */
  uploadComprobanteImagen(id: string, path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
}

/** Implementación real sobre supabase-js. */
class RealSupabaseDb implements SupabaseDb {
  constructor(private readonly client: NonNullable<ReturnType<typeof createAdminClient>>) {}

  async selectLeadByContact(businessSlug: string, contact: string): Promise<LeadRow | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("*")
      .eq("business_slug", businessSlug)
      .eq("contact", contact)
      .maybeSingle();
    if (error) throw error;
    return (data as LeadRow | null) ?? null;
  }

  async selectLeadById(id: string): Promise<LeadRow | null> {
    const { data, error } = await this.client
      .from("leads")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return (data as LeadRow | null) ?? null;
  }

  async upsertLead(row: LeadRow): Promise<void> {
    const { error } = await this.client.from("leads").upsert(row, { onConflict: "id" });
    if (error) throw error;
  }

  async listLeads(businessSlug?: string): Promise<LeadRow[]> {
    let query = this.client
      .from("leads")
      .select("*")
      .order("updated_at", { ascending: false });
    if (businessSlug) query = query.eq("business_slug", businessSlug);
    const { data, error } = await query;
    if (error) throw error;
    return (data as LeadRow[] | null) ?? [];
  }

  async selectSession(
    businessSlug: string,
    contact: string,
    channel: string,
  ): Promise<SessionRow | null> {
    const { data, error } = await this.client
      .from("sesiones")
      .select("*")
      .eq("business_slug", businessSlug)
      .eq("contact", contact)
      .eq("channel", channel)
      .maybeSingle();
    if (error) throw error;
    return (data as SessionRow | null) ?? null;
  }

  async upsertSession(row: SessionRow): Promise<void> {
    const { error } = await this.client
      .from("sesiones")
      .upsert(row, { onConflict: "business_slug,contact,channel" });
    if (error) throw error;
  }

  async selectNegocioBySlug(slug: string): Promise<NegocioRow | null> {
    const { data, error } = await this.client
      .from("negocios")
      .select("id, slug, config, whatsapp_phone_number_id, es_demo, plan")
      .eq("slug", slug)
      .maybeSingle();
    if (error) throw error;
    return (data as NegocioRow | null) ?? null;
  }

  async selectNegocioByPhoneNumberId(id: string): Promise<NegocioRow | null> {
    const { data, error } = await this.client
      .from("negocios")
      .select("id, slug, config, whatsapp_phone_number_id, es_demo, plan")
      .eq("whatsapp_phone_number_id", id)
      .maybeSingle();
    if (error) throw error;
    return (data as NegocioRow | null) ?? null;
  }

  async reclamarResumenDiario(negocioId: string, fecha: string): Promise<boolean> {
    const { error } = await this.client.from("resumenes_diarios").insert({ negocio_id: negocioId, fecha });
    if (!error) return true;
    if (error.code === "23505") return false; // ya estaba: hoy ya se mandó
    throw error;
  }

  async selectPedidosDesde(negocioId: string, desde: string): Promise<PedidoRow[]> {
    const { data, error } = await this.client
      .from("pedidos")
      .select("*")
      .eq("negocio_id", negocioId)
      .gte("created_at", desde);
    if (error) throw error;
    return (data as PedidoRow[] | null) ?? [];
  }

  async listNegociosConWhatsapp(): Promise<NegocioRow[]> {
    const { data, error } = await this.client
      .from("negocios")
      .select("id, slug, config, whatsapp_phone_number_id, es_demo, plan")
      .not("whatsapp_phone_number_id", "is", null);
    if (error) throw error;
    return (data as NegocioRow[] | null) ?? [];
  }

  async claimMessage(messageId: string): Promise<boolean> {
    const { error } = await this.client
      .from("mensajes_procesados")
      .insert({ message_id: messageId });
    if (!error) return true;
    if (error.code === "23505") return false; // ya reclamado (unique_violation)
    throw error;
  }

  async recordAiUsage(entry: {
    negocioId: string;
    proveedor: string;
    llamadas?: number;
    tokensIn?: number;
    tokensOut?: number;
    fallbacks?: number;
    imagenes?: number;
  }): Promise<void> {
    const { error } = await this.client.rpc("registrar_uso_ia", {
      p_negocio_id: entry.negocioId,
      p_proveedor: entry.proveedor,
      p_llamadas: entry.llamadas ?? 0,
      p_tokens_in: entry.tokensIn ?? 0,
      p_tokens_out: entry.tokensOut ?? 0,
      p_fallbacks: entry.fallbacks ?? 0,
      p_imagenes: entry.imagenes ?? 0,
    });
    if (error) throw error;
  }

  async sumarLlamadasIa(negocioId: string, desde: string): Promise<number> {
    // Un mes son ~31 filas por proveedor: se suman acá en vez de crear una
    // función en la base (no hace falta migración para leer).
    const { data, error } = await this.client
      .from("uso_ia")
      .select("llamadas")
      .eq("negocio_id", negocioId)
      .gte("dia", desde);
    if (error) throw error;
    return (data ?? []).reduce((total, fila) => total + Number(fila.llamadas ?? 0), 0);
  }

  async recordWhatsAppUsage(entry: {
    negocioId: string;
    recibidos?: number;
    enviados?: number;
    plantillas?: number;
  }): Promise<void> {
    const { error } = await this.client.rpc("registrar_uso_whatsapp", {
      p_negocio_id: entry.negocioId,
      p_recibidos: entry.recibidos ?? 0,
      p_enviados: entry.enviados ?? 0,
      p_plantillas: entry.plantillas ?? 0,
    });
    if (error) throw error;
  }

  async setStock(negocioId: string, serviceId: string, stock: number): Promise<void> {
    const { error } = await this.client.rpc("fijar_stock", {
      p_negocio_id: negocioId,
      p_service_id: serviceId,
      p_stock: stock,
    });
    if (error) throw error;
  }

  async selectStock(negocioId: string, serviceIds: string[]): Promise<Record<string, number>> {
    // T-224: por RPC (POST) y no con `.in()` (GET): las claves van en el
    // cuerpo, sin límite de tamaño. Con el GET, el catálogo de un mayorista
    // rompía la respuesta (UND_ERR_HEADERS_OVERFLOW) y el guardado fallaba en silencio.
    const { data, error } = await this.client.rpc("leer_stock", { p_negocio_id: negocioId, p_claves: serviceIds });
    if (error) throw error;
    return (data ?? {}) as Record<string, number>;
  }

  async setStockLote(negocioId: string, filas: { serviceId: string; stock: number }[]): Promise<void> {
    const { error } = await this.client.rpc("fijar_stock_lote", {
      p_negocio_id: negocioId,
      p_filas: filas.map((f) => ({ service_id: f.serviceId, stock: f.stock })),
    });
    if (error) throw error;
  }

  async returnStockCarrito(
    negocioId: string,
    items: { serviceId: string; cantidad: number }[],
  ): Promise<void> {
    const { error } = await this.client.rpc("devolver_stock_carrito", {
      p_negocio_id: negocioId,
      p_items: items.map((i) => ({ service_id: i.serviceId, cantidad: i.cantidad })),
    });
    if (error) throw error;
  }

  async decrementStockCarrito(
    negocioId: string,
    items: { serviceId: string; cantidad: number }[],
  ): Promise<{
    ok: boolean;
    faltantes?: string[];
    restante?: { serviceId: string; stock: number }[];
  }> {
    const { data, error } = await this.client.rpc("descontar_stock_carrito", {
      p_negocio_id: negocioId,
      p_items: items.map((i) => ({ service_id: i.serviceId, cantidad: i.cantidad })),
    });
    if (error) throw error;
    const result = data as {
      ok: boolean;
      faltantes?: string[];
      restante?: { service_id: string; stock: number }[];
    };
    return {
      ok: result.ok,
      faltantes: result.faltantes,
      restante: result.restante?.map((r) => ({ serviceId: r.service_id, stock: r.stock })),
    };
  }

  async markLowStockAlert(negocioId: string, serviceId: string): Promise<boolean> {
    const { data, error } = await this.client.rpc("marcar_alerta_stock_bajo", {
      p_negocio_id: negocioId,
      p_service_id: serviceId,
    });
    if (error) throw error;
    return data === true;
  }

  async insertComprobante(row: {
    negocioId: string;
    leadId?: string;
    referencia?: string;
    monto?: number;
    moneda?: string;
    banco?: string;
    fechaComprobante?: string;
    señales?: unknown;
  }): Promise<ComprobanteRow> {
    const { data, error } = await this.client
      .from("comprobantes")
      .insert({
        negocio_id: row.negocioId,
        lead_id: row.leadId ?? null,
        referencia: row.referencia ?? null,
        monto: row.monto ?? null,
        moneda: row.moneda ?? null,
        banco: row.banco ?? null,
        fecha_comprobante: row.fechaComprobante ?? null,
        señales: row.señales ?? null,
      })
      .select()
      .single();
    if (error) throw error;
    return data as ComprobanteRow;
  }

  async listComprobantes(negocioId: string): Promise<ComprobanteRow[]> {
    const { data, error } = await this.client
      .from("comprobantes")
      .select("*")
      .eq("negocio_id", negocioId);
    if (error) throw error;
    return (data as ComprobanteRow[] | null) ?? [];
  }

  async insertPedido(row: {
    negocioId: string;
    leadId: string;
    contacto: string;
    cliente?: string;
    items: unknown;
    total: number;
    moneda: string;
    modalidad?: string;
    direccion?: string;
    estado: string;
    stockReservado?: boolean;
  }): Promise<PedidoRow> {
    const { data, error } = await this.client.rpc("crear_pedido", {
      p_negocio_id: row.negocioId,
      p_lead_id: row.leadId,
      p_contacto: row.contacto,
      p_cliente: row.cliente ?? null,
      p_items: row.items,
      p_total: row.total,
      p_moneda: row.moneda,
      p_modalidad: row.modalidad ?? null,
      p_direccion: row.direccion ?? null,
      p_estado: row.estado,
      p_stock_reservado: row.stockReservado ?? false,
    });
    if (error) throw error;
    return data as PedidoRow;
  }

  async updatePedidoEstado(id: string, estado: string): Promise<void> {
    const { error } = await this.client
      .from("pedidos")
      .update({ estado, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  }

  async selectUltimosPedidosDeLead(leadId: string, limite: number): Promise<PedidoRow[]> {
    const { data, error } = await this.client
      .from("pedidos")
      .select("*")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(limite);
    if (error) throw error;
    return (data as PedidoRow[] | null) ?? [];
  }

  async selectPedidosAbiertosDeLead(leadId: string, estadosCerrados: string[]): Promise<PedidoRow[]> {
    const { data, error } = await this.client
      .from("pedidos")
      .select("*")
      .eq("lead_id", leadId)
      .not("estado", "in", `(${estadosCerrados.join(",")})`)
      .order("created_at", { ascending: false })
      // Desempate por número: dos pedidos del mismo cliente con la misma
      // marca de tiempo (pasa en los tests, y puede pasar con reintentos)
      // tienen que devolver siempre el más nuevo primero.
      .order("numero", { ascending: false });
    if (error) throw error;
    return (data as PedidoRow[] | null) ?? [];
  }

  async selectPedidoById(id: string): Promise<PedidoRow | null> {
    const { data, error } = await this.client.from("pedidos").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return (data as PedidoRow | null) ?? null;
  }

  async selectPedidoPorNumero(negocioId: string, numero: number): Promise<PedidoRow | null> {
    const { data, error } = await this.client
      .from("pedidos")
      .select("*")
      .eq("negocio_id", negocioId)
      .eq("numero", numero)
      .maybeSingle();
    if (error) throw error;
    return (data as PedidoRow | null) ?? null;
  }

  async selectPedidosPorEstado(negocioId: string, estados: string[]): Promise<PedidoRow[]> {
    const { data, error } = await this.client
      .from("pedidos")
      .select("*")
      .eq("negocio_id", negocioId)
      .in("estado", estados)
      .order("numero", { ascending: true });
    if (error) throw error;
    return (data as PedidoRow[] | null) ?? [];
  }

  async updatePedidoComprobante(id: string, comprobanteId: string): Promise<void> {
    const { error } = await this.client
      .from("pedidos")
      .update({ comprobante_id: comprobanteId, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  }

  async claimAvisoResumen(negocioId: string, minutos: number): Promise<boolean> {
    const { data, error } = await this.client.rpc("reclamar_aviso_resumen", {
      p_negocio_id: negocioId,
      p_minutos: minutos,
    });
    if (error) throw error;
    return data === true;
  }

  async updateDuenaEscribio(negocioId: string, cuandoISO: string): Promise<void> {
    const { error } = await this.client.from("negocios").update({ duena_escribio_at: cuandoISO }).eq("id", negocioId);
    if (error) throw error;
  }

  async selectDuenaEscribio(negocioId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("negocios")
      .select("duena_escribio_at")
      .eq("id", negocioId)
      .maybeSingle();
    if (error) throw error;
    return (data as { duena_escribio_at: string | null } | null)?.duena_escribio_at ?? null;
  }

  async insertPregunta(row: { negocio_id: string; contacto: string; cliente: string | null; pregunta: string }): Promise<void> {
    const { error } = await this.client.from("preguntas_sin_respuesta").insert(row);
    if (error) throw error;
  }

  async insertTurno(row: TurnoRow): Promise<void> {
    const { error } = await this.client.from("turnos_ia").insert(row);
    if (error) throw error;
  }

  async deleteTurnosAntesDe(iso: string): Promise<void> {
    const { error } = await this.client.from("turnos_ia").delete().lt("created_at", iso);
    if (error) throw error;
  }

  async updatePedidoCodigoRetiro(id: string, codigo: string): Promise<void> {
    const { error } = await this.client
      .from("pedidos")
      .update({ codigo_retiro: codigo, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  }

  async updatePedidoMontoPagado(id: string, montoPagado: number): Promise<void> {
    const { error } = await this.client
      .from("pedidos")
      .update({ monto_pagado: montoPagado, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  }

  async updatePedidoMoneda(id: string, cambio: { moneda: string; total: number; items: unknown }): Promise<void> {
    const { error } = await this.client
      .from("pedidos")
      .update({ moneda: cambio.moneda, total: cambio.total, items: cambio.items, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  }

  async updatePedidoDevolucion(id: string, cambios: CambiosDevolucion): Promise<void> {
    const { error } = await this.client
      .from("pedidos")
      .update({ ...cambios, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw error;
  }

  async selectPedidoEsperandoCuenta(leadId: string): Promise<PedidoRow | null> {
    const { data, error } = await this.client
      .from("pedidos")
      .select("*")
      .eq("lead_id", leadId)
      .eq("devolucion_estado", "pidiendo_cuenta")
      .order("numero", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data as PedidoRow | null) ?? null;
  }

  async uploadComprobanteImagen(id: string, path: string, bytes: Uint8Array, mimeType: string): Promise<void> {
    const { error: uploadError } = await this.client.storage
      .from("comprobantes")
      .upload(path, bytes, { contentType: mimeType, upsert: true });
    if (uploadError) throw uploadError;
    const { error } = await this.client.from("comprobantes").update({ imagen_path: path }).eq("id", id);
    if (error) throw error;
  }

  async updateComprobanteEstado(id: string, estado: string): Promise<void> {
    const { error } = await this.client.from("comprobantes").update({ estado }).eq("id", id);
    if (error) throw error;
  }

  async selectWompiCredentials(negocioId: string): Promise<{
    publicKey: string;
    integritySecret: string;
    eventsSecret: string;
  } | null> {
    const { data, error } = await this.client
      .from("negocios")
      .select("wompi_public_key, wompi_integrity_secret, wompi_events_secret")
      .eq("id", negocioId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.wompi_public_key || !data.wompi_integrity_secret || !data.wompi_events_secret) {
      return null;
    }
    return {
      publicKey: data.wompi_public_key,
      integritySecret: data.wompi_integrity_secret,
      eventsSecret: data.wompi_events_secret,
    };
  }
}

/**
 * Devuelve el acceso a Supabase, o `null` si no hay credenciales configuradas
 * (el factory cae entonces a Google Sheets o JSON local).
 */
export function createSupabaseDb(): SupabaseDb | null {
  const client = createAdminClient();
  return client ? new RealSupabaseDb(client) : null;
}
