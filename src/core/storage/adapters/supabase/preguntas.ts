/** T-199b: preguntas sin respuesta en `preguntas_sin_respuesta` (migración 0039). */
import type { SupabaseDb } from "@/core/storage/adapters/supabase/api";
import type { PreguntaNueva, PreguntaRepository } from "@/core/storage/pregunta-repository";
import { recortarPregunta } from "@/core/storage/pregunta-repository";

export class SupabasePreguntaRepository implements PreguntaRepository {
  constructor(private readonly db: SupabaseDb) {}

  async registrar(negocio: string, p: PreguntaNueva): Promise<void> {
    const pregunta = recortarPregunta(p.pregunta);
    if (!pregunta) return;
    await this.db.insertPregunta({ negocio_id: negocio, contacto: p.contacto, cliente: p.cliente ?? null, pregunta });
  }
}
