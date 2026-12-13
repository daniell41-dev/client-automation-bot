import { beforeEach, describe, expect, it } from "vitest";

import type { SupabaseDb, TurnoRow } from "@/core/storage/adapters/supabase/api";
import { SupabaseTurnoRepository } from "@/core/storage/adapters/supabase/turnos";
import type { TurnoIA } from "@/core/storage/turno-repository";

const turno: TurnoIA = {
  negocio: "neg-1",
  contacto: "573001112233",
  canal: "whatsapp",
  mensaje: "  hola  ",
  respuesta: "r".repeat(2500),
  modo: "agente",
  modelo: "gemini-3.6-flash",
  diagnostico: { acciones: ["guardar_cantidad"], bloqueos: ["precio_inventado"], reemplazada: true },
  llamadas: 1,
  tokensIn: 5532,
  tokensOut: 66,
  ms: 1500.6,
};

function fakeDb() {
  const filas: TurnoRow[] = [];
  const borrados: string[] = [];
  const db = {
    insertTurno: async (row: TurnoRow) => void filas.push(row),
    deleteTurnosAntesDe: async (iso: string) => void borrados.push(iso),
  } as unknown as SupabaseDb;
  return { db, filas, borrados };
}

describe("SupabaseTurnoRepository (T-237)", () => {
  beforeEach(() => SupabaseTurnoRepository.reiniciarLimpieza());

  it("guarda el turno con los textos recortados a los topes de la migración", async () => {
    const { db, filas } = fakeDb();
    await new SupabaseTurnoRepository(db).registrar(turno);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      negocio_id: "neg-1",
      contacto: "573001112233",
      canal: "whatsapp",
      mensaje: "hola",
      modo: "agente",
      motivo_fallback: null,
      modelo: "gemini-3.6-flash",
      acciones: ["guardar_cantidad"],
      bloqueos: ["precio_inventado"],
      reemplazada: true,
      llamadas: 1,
      tokens_in: 5532,
      tokens_out: 66,
      ms: 1501,
    });
    expect(filas[0].respuesta).toHaveLength(2000);
  });

  it("un turno del motor guiado, sin IA, guarda las listas vacías", async () => {
    const { db, filas } = fakeDb();
    await new SupabaseTurnoRepository(db).registrar({
      ...turno,
      modo: "guiado",
      modelo: undefined,
      diagnostico: undefined,
      motivoFallback: "faltan requisitos",
    });
    expect(filas[0]).toMatchObject({ modo: "guiado", modelo: null, acciones: [], bloqueos: [], reemplazada: false, motivo_fallback: "faltan requisitos" });
  });

  it("borra lo de hace más de 30 días, como mucho una vez por hora", async () => {
    const { db, borrados } = fakeDb();
    let ahora = new Date("2026-12-13T12:00:00.000Z");
    const repo = new SupabaseTurnoRepository(db, () => ahora);
    await repo.registrar(turno);
    expect(borrados).toEqual(["2026-11-13T12:00:00.000Z"]);
    // A los 10 minutos no vuelve a borrar (el webhook guarda un turno por mensaje).
    ahora = new Date("2026-12-13T12:10:00.000Z");
    await repo.registrar(turno);
    expect(borrados).toHaveLength(1);
    // Pasada la hora, sí, aunque sea otra instancia del repositorio.
    ahora = new Date("2026-12-13T13:01:00.000Z");
    await new SupabaseTurnoRepository(db, () => ahora).registrar(turno);
    expect(borrados).toEqual(["2026-11-13T12:00:00.000Z", "2026-11-13T13:01:00.000Z"]);
  });
});
