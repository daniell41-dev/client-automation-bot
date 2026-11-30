/**
 * T-146: eliminar varios productos del catálogo de una vez, y qué pasa
 * cuando el catálogo queda vacío.
 *
 * Un asistente sin productos no tiene nada que ofrecer: si siguiera
 * activo, contestaría "no tenemos eso" a todo el que escriba. Por eso un
 * catálogo vacío pausa al asistente, y no se puede volver a activar hasta
 * que haya al menos un producto. Al agregar productos NO se reactiva solo:
 * la dueña decide cuándo vuelve a atender (puede estar cargando la lista
 * nueva de a poco).
 */

import type { BusinessConfig, Service } from "@/core/types";

export function catalogoVacio(config: Pick<BusinessConfig, "services">): boolean {
  return config.services.length === 0;
}

/** Pausa al asistente si el catálogo quedó vacío. Devuelve si quedó vacío (para avisarle a la dueña). */
export function pausarSiCatalogoVacio(config: BusinessConfig): boolean {
  if (!catalogoVacio(config)) return false;
  config.botActivo = false;
  return true;
}

/** ¿Se puede encender el asistente? No con el catálogo vacío. */
export function puedeActivarse(config: Pick<BusinessConfig, "services">): boolean {
  return !catalogoVacio(config);
}

/**
 * Los productos que quedan y cuántos se eliminaron. Un id que ya no existe
 * (otra pestaña lo borró antes) simplemente no cuenta: eliminar dos veces lo
 * mismo no es un error.
 */
export function quitarProductos(services: Service[], ids: string[]): { restantes: Service[]; eliminados: number } {
  const quitar = new Set(ids);
  const restantes = services.filter((s) => !quitar.has(s.id));
  return { restantes, eliminados: services.length - restantes.length };
}
