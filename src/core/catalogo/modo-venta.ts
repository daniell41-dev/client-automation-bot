/**
 * T-167: si los productos del negocio se VENDEN (pedido) o se AGENDAN (cita).
 *
 * Antes solo se elegía en la plantilla del rubro, desde el back office: un
 * negocio creado desde un rubro de citas (la "Tienda virtual" de la prueba)
 * le preguntaba fecha y hora a quien pedía una pantalla de Netflix, y la
 * dueña no tenía cómo arreglarlo.
 */

import type { BusinessConfig, ModoItem } from "@/core/types";

/** El modo que se le muestra a la dueña en Configuración. */
export function modoDeVenta(config: Pick<BusinessConfig, "catalogo" | "services">): ModoItem {
  if (config.catalogo?.modoPorDefecto) return config.catalogo.modoPorDefecto;
  // Sin modo del negocio, cada producto decide (y sin nada, es cita). Si
  // todos están marcados "pedido", eso es lo que la dueña ve en la práctica.
  const marcados = config.services.map((s) => s.modo);
  return marcados.length > 0 && marcados.every((m) => m === "pedido") ? "pedido" : "cita";
}

/**
 * La config con el modo elegido por la dueña. Se aplica a TODOS los
 * productos (se borra el modo puesto en cada uno): el portal no tiene un
 * modo por producto, y si uno quedaba con "cita" de la plantilla, el cambio
 * no se notaba. Si el modo no cambió, no se toca nada: así un negocio mixto
 * armado desde su rubro (un taller que agenda el servicio y vende el
 * repuesto) no pierde nada al guardar otra cosa en Configuración.
 */
export function cambiarModoDeVenta<T extends Pick<BusinessConfig, "catalogo" | "services">>(config: T, modo: ModoItem): T {
  if (modoDeVenta(config) === modo && config.catalogo?.modoPorDefecto === modo) return config;
  if (modoDeVenta(config) === modo && !config.services.some((s) => s.modo && s.modo !== modo)) {
    return { ...config, catalogo: { ...config.catalogo, modoPorDefecto: modo } };
  }
  return {
    ...config,
    catalogo: { ...config.catalogo, modoPorDefecto: modo },
    services: config.services.map((s) => ({ ...s, modo: undefined })),
  };
}
