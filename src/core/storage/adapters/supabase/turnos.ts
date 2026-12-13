/** T-237: turnos del asistente en `turnos_ia` (migración 0041). */
import type { SupabaseDb } from "@/core/storage/adapters/supabase/api";
import type { TurnoIA, TurnoRepository } from "@/core/storage/turno-repository";
import { DIAS_REGISTRO_TURNOS, MAX_MENSAJE, MAX_RESPUESTA, recortarTexto } from "@/core/storage/turno-repository";

/** Cada cuánto, como mucho, se borran los turnos viejos desde un mismo proceso. */
const LIMPIEZA_CADA_MS = 60 * 60_000;

export class SupabaseTurnoRepository implements TurnoRepository {
  /**
   * Compartido entre instancias: el webhook crea un repositorio por mensaje,
   * y sin esto se borraría en CADA turno. Con un borrado por hora por
   * proceso alcanza para la retención de 30 días, sin depender de pg_cron.
   */
  private static ultimaLimpieza = 0;

  constructor(
    private readonly db: SupabaseDb,
    private readonly ahora: () => Date = () => new Date(),
  ) {}

  async registrar(t: TurnoIA): Promise<void> {
    await this.db.insertTurno({
      negocio_id: t.negocio,
      contacto: t.contacto,
      canal: t.canal,
      mensaje: recortarTexto(t.mensaje, MAX_MENSAJE),
      respuesta: recortarTexto(t.respuesta, MAX_RESPUESTA),
      modo: t.modo,
      motivo_fallback: t.motivoFallback ?? null,
      modelo: t.modelo ?? null,
      acciones: t.diagnostico?.acciones ?? [],
      bloqueos: t.diagnostico?.bloqueos ?? [],
      reemplazada: t.diagnostico?.reemplazada ?? false,
      llamadas: t.llamadas,
      tokens_in: t.tokensIn,
      tokens_out: t.tokensOut,
      ms: Math.round(t.ms),
    });
    await this.limpiarViejos();
  }

  private async limpiarViejos(): Promise<void> {
    const ahora = this.ahora();
    if (ahora.getTime() - SupabaseTurnoRepository.ultimaLimpieza < LIMPIEZA_CADA_MS) return;
    SupabaseTurnoRepository.ultimaLimpieza = ahora.getTime();
    const limite = new Date(ahora.getTime() - DIAS_REGISTRO_TURNOS * 24 * 3600_000);
    await this.db.deleteTurnosAntesDe(limite.toISOString());
  }

  /** Solo para pruebas: que cada caso arranque sin el borrado de otro. */
  static reiniciarLimpieza(): void {
    SupabaseTurnoRepository.ultimaLimpieza = 0;
  }
}
