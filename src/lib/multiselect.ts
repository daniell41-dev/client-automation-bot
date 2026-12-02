/**
 * T-176: la búsqueda de la lista con selección múltiple (las monedas que
 * acepta el negocio). La lista va a crecer con cada país nuevo: buscar
 * "pesos" o "cop" tiene que encontrarla sin pelear con tildes ni mayúsculas.
 */

export interface OpcionMultiselect {
  valor: string;
  etiqueta: string;
}

const normalizar = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/** Las opciones cuyo nombre o código contiene lo buscado. */
export function filtrarOpciones<T extends OpcionMultiselect>(opciones: T[], busqueda: string): T[] {
  const q = normalizar(busqueda);
  if (!q) return opciones;
  return opciones.filter((o) => normalizar(`${o.etiqueta} ${o.valor}`).includes(q));
}
