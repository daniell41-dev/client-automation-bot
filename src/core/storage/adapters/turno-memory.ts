/** T-237: sin Supabase (desarrollo local y pruebas), los turnos quedan en memoria. */
import type { TurnoIA, TurnoRepository } from "@/core/storage/turno-repository";

export class MemoryTurnoRepository implements TurnoRepository {
  readonly guardados: TurnoIA[] = [];

  async registrar(turno: TurnoIA): Promise<void> {
    this.guardados.push(turno);
  }
}
