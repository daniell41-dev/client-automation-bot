/**
 * T-237: el resumen de los turnos del asistente que se ve en el back office
 * (Back office → Respuestas). Puro: recibe las filas ya leídas de `turnos_ia`.
 *
 * Qué cuenta como "problema" sale de lo que sirve para el examen: un turno en
 * que la IA falló y respondió el motor guiado, uno en que el filtro frenó lo
 * que escribió la IA, o uno en que la IA propuso acciones y el código igual
 * tuvo que cambiar su texto. Esos son los chats de los que salen los casos
 * nuevos (docs/23 §6: "cada falla nueva se agrega al examen").
 */

export interface FilaTurno {
  modo: "agente" | "guiado";
  motivo_fallback: string | null;
  bloqueos: string[] | null;
  reemplazada: boolean;
  tokens_in: number;
  ms: number;
}

export interface ResumenTurnos {
  total: number;
  /** Turnos que redactó la IA (modo agente). */
  conIa: number;
  /** El negocio tiene IA y este turno no la pudo usar (falla, no decisión del negocio). */
  fallas: number;
  /** El filtro descartó el texto de la IA. */
  frenadas: number;
  tokensPromedio: number;
  msPromedio: number;
}

export function esProblema(t: FilaTurno): boolean {
  return Boolean(t.motivo_fallback) || (t.bloqueos?.length ?? 0) > 0 || (t.modo === "agente" && t.reemplazada);
}

export function resumirTurnos(filas: FilaTurno[]): ResumenTurnos {
  const conIa = filas.filter((t) => t.modo === "agente");
  // El promedio de tokens y de demora solo tiene sentido sobre los turnos con
  // IA: los del motor guiado no gastan y tardan milisegundos, y bajarían el
  // promedio hasta esconder una IA lenta.
  const promedio = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  return {
    total: filas.length,
    conIa: conIa.length,
    fallas: filas.filter((t) => Boolean(t.motivo_fallback)).length,
    frenadas: filas.filter((t) => (t.bloqueos?.length ?? 0) > 0).length,
    tokensPromedio: promedio(conIa.map((t) => t.tokens_in)),
    msPromedio: promedio(conIa.map((t) => t.ms)),
  };
}

/** "37 %" con el total en cero sin dividir por cero. */
export function porcentaje(parte: number, total: number): string {
  return total ? `${Math.round((parte / total) * 100)} %` : "—";
}
