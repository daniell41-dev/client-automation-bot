/**
 * T-145: el plan para pasar de los 6 rubros viejos a los 4 nuevos (Belleza,
 * Restaurante, Tienda / Mayorista, Servicios). Es una función pura, separada
 * del script que escribe en Supabase (`rubros-unificar.ts`), para poder
 * probar cada caso sin base de datos.
 *
 * Reglas:
 * - El rubro nuevo CONSERVA el `id` de uno viejo (el primero de la lista:
 *   "estetica" para Belleza, "ropa" para Tienda) cuando todavía no existe.
 *   Así los negocios de ese rubro, la demo (`es_demo`) y las asignaciones no
 *   se tocan: solo cambian el slug, el nombre y la plantilla.
 * - Si el rubro nuevo ya existe (alguien corrió el seed antes), todos los
 *   viejos se juntan en él.
 * - Los negocios y asignaciones de un rubro que se borra pasan al nuevo. Una
 *   asignación repetida (la dueña ya tenía Estética y Peluquería) se borra en
 *   vez de duplicarse: la tabla no admite dos veces el mismo par.
 * - Un rubro solo se borra después de mover todo lo que apunta a él.
 */

export interface RubroFila {
  id: string;
  slug: string;
}
export interface NegocioFila {
  id: string;
  rubro_id: string;
}
export interface AsignacionFila {
  id: string;
  user_id: string;
  rubro_id: string;
}

export interface PlanUnificacion {
  /** Rubro viejo que se queda con su id y pasa a ser el nuevo. */
  renombrar: { id: string; deSlug: string; aSlug: string }[];
  moverNegocios: { negocioId: string; deRubroId: string; aSlug: string }[];
  moverAsignaciones: { asignacionId: string; aSlug: string }[];
  borrarAsignaciones: string[];
  borrarRubros: { id: string; slug: string }[];
}

export function planUnificacion(
  mapa: Record<string, string>,
  rubros: RubroFila[],
  negocios: NegocioFila[],
  asignaciones: AsignacionFila[],
): PlanUnificacion {
  const plan: PlanUnificacion = {
    renombrar: [],
    moverNegocios: [],
    moverAsignaciones: [],
    borrarAsignaciones: [],
    borrarRubros: [],
  };
  const porSlug = new Map(rubros.map((r) => [r.slug, r]));
  const destinos = [...new Set(Object.values(mapa))];

  for (const destino of destinos) {
    const origenes = Object.keys(mapa)
      .filter((viejo) => mapa[viejo] === destino)
      .map((viejo) => porSlug.get(viejo))
      .filter((r): r is RubroFila => r !== undefined);
    if (origenes.length === 0) continue; // nada viejo que unificar (base nueva)

    let destinoId = porSlug.get(destino)?.id;
    let aBorrar = origenes;
    if (!destinoId) {
      const [primero, ...resto] = origenes;
      plan.renombrar.push({ id: primero.id, deSlug: primero.slug, aSlug: destino });
      destinoId = primero.id;
      aBorrar = resto;
    }

    // Quién ya tiene el destino asignado (incluidas las que se mueven ahora).
    const conDestino = new Set(asignaciones.filter((a) => a.rubro_id === destinoId).map((a) => a.user_id));
    for (const viejo of aBorrar) {
      for (const n of negocios.filter((n) => n.rubro_id === viejo.id)) {
        plan.moverNegocios.push({ negocioId: n.id, deRubroId: viejo.id, aSlug: destino });
      }
      for (const a of asignaciones.filter((a) => a.rubro_id === viejo.id)) {
        if (conDestino.has(a.user_id)) {
          plan.borrarAsignaciones.push(a.id);
        } else {
          plan.moverAsignaciones.push({ asignacionId: a.id, aSlug: destino });
          conDestino.add(a.user_id);
        }
      }
      plan.borrarRubros.push({ id: viejo.id, slug: viejo.slug });
    }
  }
  return plan;
}
