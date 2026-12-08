/**
 * T-199b: las preguntas que el asistente no supo responder ("consultar_tienda").
 * Quedan guardadas para que la dueña las vea en el portal y cargue el dato una
 * vez, en vez de que se lo pregunten cada semana.
 */

export interface PreguntaNueva {
  contacto: string;
  cliente?: string;
  pregunta: string;
}

export interface PreguntaRepository {
  /** Guarda una pregunta sin respuesta de este negocio (id de Supabase o slug). */
  registrar(negocio: string, pregunta: PreguntaNueva): Promise<void>;
}

/** El tope de la columna (500): una pregunta más larga se corta, no se pierde. */
export function recortarPregunta(texto: string): string {
  const t = texto.trim().replace(/\s+/g, " ");
  return t.length > 500 ? `${t.slice(0, 499)}…` : t;
}
