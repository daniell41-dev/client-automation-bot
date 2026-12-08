/** T-199b: sin Supabase (desarrollo local y pruebas), las preguntas quedan en memoria. */
import type { PreguntaNueva, PreguntaRepository } from "@/core/storage/pregunta-repository";
import { recortarPregunta } from "@/core/storage/pregunta-repository";

export class MemoryPreguntaRepository implements PreguntaRepository {
  readonly guardadas: (PreguntaNueva & { negocio: string })[] = [];

  async registrar(negocio: string, p: PreguntaNueva): Promise<void> {
    this.guardadas.push({ negocio, ...p, pregunta: recortarPregunta(p.pregunta) });
  }
}
