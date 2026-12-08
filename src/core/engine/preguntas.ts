/**
 * T-199b: la respuesta de la dueña a una pregunta que el asistente no supo
 * contestar se suma a la "Información del negocio" (`ai.knowledge`), que la IA
 * lee en cada mensaje. Así el dato se carga UNA vez y deja de llegarle la
 * misma consulta cada semana.
 *
 * Va como "Pregunta: … Respuesta: …" para que la IA lo reconozca como un dato
 * del negocio (T-218: lo que está en la información del negocio lo puede
 * decir; lo que no, lo consulta).
 */

/** Máximo de caracteres de una respuesta: es un dato, no un folleto. */
export const MAX_RESPUESTA = 500;

/** La información del negocio con la respuesta nueva al final. */
export function agregarRespuestaAlConocimiento(conocimiento: string | undefined, pregunta: string, respuesta: string): string {
  const p = pregunta.trim().replace(/\s+/g, " ");
  const r = respuesta.trim().replace(/\s+/g, " ").slice(0, MAX_RESPUESTA);
  const linea = `Pregunta de un cliente: «${p}». Respuesta: ${r}`;
  const actual = (conocimiento ?? "").trimEnd();
  return actual ? `${actual}\n\n${linea}` : linea;
}
