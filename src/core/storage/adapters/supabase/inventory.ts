/**
 * Adaptador de stock sobre Supabase (T-21). Traduce `InventoryRepository` a
 * `setStock`/`decrementStockCarrito` de `SupabaseDb` — ver migración 0010.
 */

import type {
  InventoryRepository,
  StockItem,
  StockResult,
} from "@/core/storage/inventory-repository";
import type { SupabaseDb } from "@/core/storage/adapters/supabase/api";

/**
 * T-224: cuántas claves se piden por consulta. `selectStock` arma un GET con
 * `in.(clave1,clave2,…)`: con todo el catálogo de un mayorista (cientos de
 * referencias por talla) la petición quedaba tan larga que la respuesta traía
 * encabezados enormes y Node la cortaba (`UND_ERR_HEADERS_OVERFLOW`, visto en
 * producción en dic-2026). Al guardar el Catálogo eso hacía fallar en silencio
 * la sincronización con el inventario, y la página no mostraba "Quedan".
 */
export const CLAVES_POR_CONSULTA = 150;

export class SupabaseInventoryRepository implements InventoryRepository {
  constructor(private readonly db: SupabaseDb) {}

  async setStock(negocio: string, serviceId: string, stock: number): Promise<void> {
    await this.db.setStock(negocio, serviceId, stock);
  }

  async getStock(negocio: string, serviceIds: string[]): Promise<Record<string, number>> {
    if (serviceIds.length === 0) return {};
    const tandas = Array.from({ length: Math.ceil(serviceIds.length / CLAVES_POR_CONSULTA) }, (_, i) =>
      serviceIds.slice(i * CLAVES_POR_CONSULTA, (i + 1) * CLAVES_POR_CONSULTA),
    );
    const partes = await Promise.all(tandas.map((claves) => this.db.selectStock(negocio, claves)));
    return Object.assign({}, ...partes);
  }

  async decrementCart(negocio: string, items: StockItem[]): Promise<StockResult> {
    const result = await this.db.decrementStockCarrito(
      negocio,
      items.map((i) => ({ serviceId: i.serviceId, cantidad: i.cantidad })),
    );
    return result;
  }

  async markLowStockAlert(negocio: string, serviceId: string): Promise<boolean> {
    return this.db.markLowStockAlert(negocio, serviceId);
  }

  async incrementCart(negocio: string, items: StockItem[]): Promise<void> {
    await this.db.returnStockCarrito(
      negocio,
      items.map((i) => ({ serviceId: i.serviceId, cantidad: i.cantidad })),
    );
  }
}
