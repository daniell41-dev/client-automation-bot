/**
 * T-157: topes de los archivos que la dueña sube desde Configuración, para
 * revisarlos en el navegador ANTES de enviarlos.
 *
 * Por qué en el navegador: un archivo más grande que el límite de las Server
 * Actions (11 MB en next.config.ts) no llega a la acción, que es donde está
 * el mensaje amable; Next corta la petición y la dueña veía la pantalla
 * "Algo salió mal". Pasó con el catálogo en PDF de un mayorista, que con las
 * fotos de 116 productos pesa fácil 20 MB o más.
 *
 * Mismos números que los buckets (migraciones 0022 y 0031) y que las
 * acciones de `src/app/portal/actions.ts`, que vuelven a revisarlo.
 */

import { formato, textos } from "@/textos";

export const MAX_QR_BYTES = 2 * 1024 * 1024;
export const MAX_CATALOGO_PDF_BYTES = 10 * 1024 * 1024;

const mb = (bytes: number) =>
  new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024));

/** El mensaje para la dueña si el archivo pasa el tope, o `null` si está bien. */
export function motivoArchivoMuyGrande(bytes: number, max: number, tipo: "pdf" | "imagen"): string | null {
  if (bytes <= max) return null;
  const consejo = tipo === "pdf" ? textos.comun.consejoPdfGrande : textos.comun.consejoImagenGrande;
  return formato(textos.comun.archivoMuyGrande, { pesa: mb(bytes), max: mb(max), consejo });
}
