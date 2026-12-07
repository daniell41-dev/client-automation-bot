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
 * Mismos números que los buckets (migraciones 0022 y 0034) y que las
 * acciones de `src/app/portal/actions.ts`, que vuelven a revisarlo.
 *
 * T-158: el catálogo sube a 30 MB y ya no pasa por el servidor (va directo
 * del navegador al almacenamiento con un permiso firmado). De 10 MB para
 * arriba se deja subir, pero se avisa: cada cliente lo descarga por datos.
 */

import { formato, textos } from "@/textos";

export const MAX_QR_BYTES = 2 * 1024 * 1024;
/** T-203: mismo tope que el bucket `productos` (0038); el portal la reduce antes, así que casi nunca se acerca. */
export const MAX_FOTO_PRODUCTO_BYTES = 1024 * 1024;
export const MAX_CATALOGO_PDF_BYTES = 30 * 1024 * 1024;
/** Desde aquí el PDF sube, pero con aviso: a los clientes les tarda en descargar. */
export const AVISO_CATALOGO_PDF_BYTES = 10 * 1024 * 1024;

const mb = (bytes: number) =>
  new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024));

/** El mensaje para la dueña si el archivo pasa el tope, o `null` si está bien. */
export function motivoArchivoMuyGrande(bytes: number, max: number, tipo: "pdf" | "imagen"): string | null {
  if (bytes <= max) return null;
  const consejo = tipo === "pdf" ? textos.comun.consejoPdfGrande : textos.comun.consejoImagenGrande;
  return formato(textos.comun.archivoMuyGrande, { pesa: mb(bytes), max: mb(max), consejo });
}

/** T-158: aviso suave (no bloquea) para un PDF pesado pero dentro del tope. */
export function avisoArchivoPesado(bytes: number): string | null {
  if (bytes <= AVISO_CATALOGO_PDF_BYTES || bytes > MAX_CATALOGO_PDF_BYTES) return null;
  return formato(textos.comun.avisoPdfPesado, { pesa: mb(bytes) });
}

/**
 * T-158: la ruta que el navegador dice haber subido tiene que ser una que el
 * servidor pudo haber firmado para ESTE negocio: "<id del negocio>/catalogo-<número>.pdf".
 * Sin esto, una dueña podría apuntar su catálogo al archivo de otro negocio.
 */
export function rutaCatalogoValida(ruta: string, negocioId: string): boolean {
  return ruta.startsWith(`${negocioId}/`) && /^[^/]+\/catalogo-\d+\.pdf$/.test(ruta);
}

/** T-203: igual que el catálogo, la foto solo puede ir a una ruta de ESTE negocio: "<id>/foto-<número>.jpg". */
export function rutaFotoValida(ruta: string, negocioId: string): boolean {
  return ruta.startsWith(`${negocioId}/`) && /^[^/]+\/foto-\d+\.jpg$/.test(ruta);
}

/** El tamaño total de un `Content-Range: bytes 0-4/25165824`, o `null` si no viene. */
export function totalDeContentRange(cabecera: string | null): number | null {
  const m = cabecera?.match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}
