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

export class SupabaseInventoryRepository implements InventoryRepository {
  constructor(private readonly db: SupabaseDb) {}

  async setStock(negocio: string, serviceId: string, stock: number): Promise<void> {
    await this.db.setStock(negocio, serviceId, stock);
  }

  async setStockMany(negocio: string, filas: { clave: string; stock: number }[]): Promise<void> {
    if (filas.length === 0) return;
    // Sin repetidas: dos filas con la misma clave romperían el `on conflict` de la función.
    const unicas = new Map(filas.map((f) => [f.clave, f.stock]));
    await this.db.setStockLote(negocio, [...unicas].map(([serviceId, stock]) => ({ serviceId, stock })));
  }

  async getStock(negocio: string, serviceIds: string[]): Promise<Record<string, number>> {
    return serviceIds.length ? this.db.selectStock(negocio, serviceIds) : {};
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
