/**
 * Resolución dinámica de negocios.
 *
 * El SaaS guarda los negocios en Supabase (tabla `negocios`, config en JSONB).
 * Estas funciones async buscan primero en la base y, si no hay Supabase
 * configurado o no existe la fila, caen al registry estático de código
 * (`registry.ts`), que sigue siendo la fuente en desarrollo sin credenciales.
 *
 * El motor (`handleIncoming`) no cambia: recibe el `BusinessConfig` resuelto.
 */

import type { BusinessConfig } from "@/core/types";
import { parseBusinessConfig } from "@/core/config-schema";
import { aplicarTasa } from "@/core/catalogo/tasa";
import { createSupabaseDb } from "@/core/storage/adapters/supabase/api";
import {
  getBusinessBySlug,
  getBusinessByPhoneNumberId,
} from "@/businesses/registry";
import { cached } from "@/businesses/business-cache";
import { PLAN_POR_DEFECTO, planDe, type PlanId } from "@/core/planes";

/** Info extra del negocio que necesita la capa web (no el motor). */
export interface ResolvedBusiness {
  config: BusinessConfig;
  /** `true` si es el negocio de demostración pública. */
  esDemo: boolean;
  /**
   * UUID de `negocios.id` en Supabase. `undefined` si el negocio vino del
   * registry estático (sin Supabase o sin fila en la base) — ahí no hay un
   * id real que atribuir en `uso_ia` (T-07).
   */
  negocioId?: string;
  /**
   * `phone_number_id` de WhatsApp del negocio (T-24.5): lo necesita el
   * webhook de Wompi para mandar el WhatsApp de confirmación/rechazo sin
   * depender de que el evento llegue dentro de una request de WhatsApp.
   * `undefined` en el registry estático — ahí no hay una fila con ese dato
   * resuelta por slug (solo el mapeo inverso phone->slug).
   */
  whatsappPhoneNumberId?: string;
  /** T-147: plan del negocio, para el tope mensual de IA. Plus si no se sabe. */
  plan: PlanId;
}

/** Busca por slug: Supabase primero, registry estático como fallback. */
export async function resolveBusinessBySlug(
  slug: string,
): Promise<ResolvedBusiness | null> {
  return cached(`slug:${slug}`, () => fetchBySlug(slug));
}

/** Busca por phone_number_id de WhatsApp: Supabase primero, registry después. */
export async function resolveBusinessByPhoneNumberId(
  phoneNumberId: string,
): Promise<ResolvedBusiness | null> {
  return cached(`phone:${phoneNumberId}`, () => fetchByPhoneNumberId(phoneNumberId));
}

async function fetchBySlug(slug: string): Promise<ResolvedBusiness | null> {
  const db = createSupabaseDb();
  if (db) {
    const row = await db.selectNegocioBySlug(slug);
    if (row) {
      // T-177: con la tasa del día, el precio principal sale del precio en dólares.
      const parseada = parseBusinessConfig(row.config);
      const config = parseada && aplicarTasa(parseada);
      if (config) {
        return {
          config,
          esDemo: row.es_demo,
          negocioId: row.id,
          whatsappPhoneNumberId: row.whatsapp_phone_number_id ?? undefined,
          plan: planDe(row.plan),
        };
      }
      console.warn(`[resolve] config inválida en DB para negocio "${slug}"`);
    }
  }
  const fallback = getBusinessBySlug(slug);
  return fallback ? { config: fallback, esDemo: false, plan: PLAN_POR_DEFECTO } : null;
}

async function fetchByPhoneNumberId(
  phoneNumberId: string,
): Promise<ResolvedBusiness | null> {
  const db = createSupabaseDb();
  if (db) {
    const row = await db.selectNegocioByPhoneNumberId(phoneNumberId);
    if (row) {
      // T-177: con la tasa del día, el precio principal sale del precio en dólares.
      const parseada = parseBusinessConfig(row.config);
      const config = parseada && aplicarTasa(parseada);
      if (config) return { config, esDemo: row.es_demo, negocioId: row.id, plan: planDe(row.plan) };
      console.warn(
        `[resolve] config inválida en DB para phone_number_id "${phoneNumberId}"`,
      );
    }
  }
  const fallback = getBusinessByPhoneNumberId(phoneNumberId);
  return fallback ? { config: fallback, esDemo: false, plan: PLAN_POR_DEFECTO } : null;
}
