/**
 * Adaptador de leads sobre Supabase (Postgres).
 *
 * Espejo de los adaptadores JSON y Google Sheets, pero con upsert nativo por
 * `id` y filtrado/orden en la base. Es el backend principal del SaaS.
 */

import type {
  Channel,
  ConversationStage,
  FollowUpThreshold,
  Lead,
  LeadState,
} from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import { leerOrigen } from "@/core/engine/origen";
import type { LeadRow, SupabaseDb } from "@/core/storage/adapters/supabase/api";

/**
 * Exportadas (T-20): el portal las reutiliza en `marcarAtendido`
 * (`app/portal/actions.ts`) para el cierre manual — un solo lugar con el
 * mapeo `Lead` ↔ fila de `leads`, en vez de duplicar la lista de columnas.
 */
export function toRow(lead: Lead, negocioId: string | undefined): LeadRow {
  return {
    id: lead.id,
    business_slug: lead.businessSlug,
    channel: lead.channel,
    contact: lead.contact,
    name: lead.name ?? null,
    service_id: lead.serviceId ?? null,
    tentative_date: lead.tentativeDate ?? null,
    state: lead.state,
    stage: lead.stage,
    created_at: lead.createdAt,
    updated_at: lead.updatedAt,
    last_inbound_at: lead.lastInboundAt,
    follow_ups_sent: lead.followUpsSent ?? [],
    notes: lead.notes ?? null,
    appointment_at: lead.appointmentAt ?? null,
    confirmed_at: lead.confirmedAt ?? null,
    // T-21: sin mapear acá, un pedido armado en varios turnos ("2 harinas",
    // después "1 aceite") se perdería entre un webhook y el siguiente al
    // recargar el lead desde la base.
    items: lead.items ?? null,
    // T-36: la modalidad y la dirección también se arman en varios turnos
    // ("Domicilio", después la dirección, después "sí").
    entrega: lead.entrega ?? null,
    direccion: lead.direccion ?? null,
    // T-120 (migración 0030). Solo se manda si hay origen: así un deploy que
    // llega antes que la migración sigue guardando los leads sin anuncio.
    ...(lead.origen && { origen: lead.origen }),
    negocio_id: negocioId ?? null,
    // T-106 (migración 0027): solo se manda cuando es `true`. Si la columna
    // todavía no existe en la base (migración sin correr el día del
    // despliegue), un `false` en cada guardado rompería TODOS los mensajes;
    // así solo falla el caso raro de alguien que pidió que no le escriban.
    ...(lead.noContactar && { no_contactar: true }),
    // T-155 (migración 0033): mismo criterio, solo cuando hay pausa. Además,
    // nunca se manda null: si la dueña reactiva el asistente mientras llega
    // un mensaje, este guardado no debe volver a pausarlo ni despausarlo.
    ...(lead.atencionHumanaDesde && { atencion_humana_desde: lead.atencionHumanaDesde }),
    // T-240 (migración 0042): mismo criterio. Nunca se manda null: una fecha
    // vieja que queda en la base no molesta (`finDeLaPausa` ignora un `hasta`
    // anterior al `desde`), y así un despliegue antes de la migración solo
    // falla en el chat que la dueña atiende desde la app, no en todos.
    ...(lead.atencionHumanaHasta && { atencion_humana_hasta: lead.atencionHumanaHasta }),
    // T-164 (migración 0035): se manda solo si el lead la tocó. `null` borra
    // la moneda del pedido anterior; un lead que nunca eligió no manda el
    // campo, así un deploy antes de la migración no rompe a los demás negocios.
    ...(lead.monedaPago !== undefined && { moneda_pago: lead.monedaPago }),
    // T-154: igual que moneda_pago, solo si el lead la tiene (migración 0037).
    ...(lead.datosPostPago !== undefined && { datos_post_pago: lead.datosPostPago }),
  };
}

export function fromRow(row: LeadRow): Lead {
  return {
    id: row.id,
    businessSlug: row.business_slug,
    channel: row.channel as Channel,
    contact: row.contact,
    name: row.name ?? undefined,
    serviceId: row.service_id ?? undefined,
    tentativeDate: row.tentative_date ?? undefined,
    state: row.state as LeadState,
    stage: row.stage as ConversationStage,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastInboundAt: row.last_inbound_at,
    followUpsSent: (row.follow_ups_sent ?? []) as FollowUpThreshold[],
    notes: row.notes ?? undefined,
    appointmentAt: row.appointment_at ?? undefined,
    confirmedAt: row.confirmed_at ?? undefined,
    items: row.items ?? undefined,
    entrega: row.entrega ?? undefined,
    direccion: row.direccion ?? undefined,
    // `leerOrigen` y no un cast: es un jsonb, y uno mal formado no debe
    // impedir cargar el lead.
    origen: leerOrigen(row.origen),
    ...(row.no_contactar && { noContactar: true }),
    ...(row.atencion_humana_desde && { atencionHumanaDesde: row.atencion_humana_desde }),
    ...(row.atencion_humana_hasta && { atencionHumanaHasta: row.atencion_humana_hasta }),
    ...(row.moneda_pago && { monedaPago: row.moneda_pago }),
    ...(row.datos_post_pago && { datosPostPago: row.datos_post_pago }),
  };
}

export class SupabaseLeadRepository implements LeadRepository {
  constructor(
    private readonly db: SupabaseDb,
    /** FK de conveniencia (T-08) — ver el comentario de `LeadRow.negocio_id`. */
    private readonly negocioId?: string,
  ) {}

  async findByContact(businessSlug: string, contact: string): Promise<Lead | null> {
    const row = await this.db.selectLeadByContact(businessSlug, contact);
    return row ? fromRow(row) : null;
  }

  async getById(id: string): Promise<Lead | null> {
    const row = await this.db.selectLeadById(id);
    return row ? fromRow(row) : null;
  }

  async save(lead: Lead): Promise<Lead> {
    await this.db.upsertLead(toRow(lead, this.negocioId));
    return lead;
  }

  async list(businessSlug?: string): Promise<Lead[]> {
    const rows = await this.db.listLeads(businessSlug);
    return rows.map(fromRow);
  }
}
