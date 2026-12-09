/**
 * T-226: registro de las fallas del inventario, para que el monitor avise.
 *
 * En dic-2026 la sincronización de unidades falló en cada guardado del
 * Catálogo durante días y nadie se enteró: el error solo quedaba en el
 * registro del servidor. Ahora cada falla del inventario se anota aquí y
 * `/api/health` (que el monitor consulta cada minuto) la informa durante un
 * rato, así el aviso llega al celular.
 *
 * Vive en `globalThis` con `Symbol.for` por la misma razón que el caché de
 * negocios (T-220): Next arma por separado el webhook y el portal, y cada uno
 * tendría su propia copia de una variable de módulo.
 */

/** Cuánto tiempo después de una falla el chequeo de salud la sigue informando. */
export const VENTANA_FALLA_MS = 15 * 60 * 1000;

interface Falla {
  donde: string;
  en: number;
}

const CLAVE = Symbol.for("aurela.salud-inventario");
type ConRegistro = typeof globalThis & { [CLAVE]?: { ultima?: Falla } };
const registro = ((globalThis as ConRegistro)[CLAVE] ??= {});

/** Anota una falla del inventario (además de dejarla en el registro del servidor). */
export function registrarFallaInventario(donde: string, err: unknown, ahora: number = Date.now()): void {
  registro.ultima = { donde, en: ahora };
  console.error(`[inventario] falla al ${donde}:`, err);
}

/** La última falla si fue hace menos de `VENTANA_FALLA_MS`; `null` si no hubo. */
export function fallaRecienteInventario(ahora: number = Date.now()): { donde: string; haceMin: number } | null {
  const f = registro.ultima;
  if (!f || ahora - f.en > VENTANA_FALLA_MS) return null;
  return { donde: f.donde, haceMin: Math.floor((ahora - f.en) / 60000) };
}

/** Solo para tests. */
export function olvidarFallasInventario(): void {
  delete registro.ultima;
}
