import { describe, expect, it } from "vitest";

import type { SupabaseDb } from "@/core/storage/adapters/supabase/api";
import { SupabasePreguntaRepository } from "@/core/storage/adapters/supabase/preguntas";

describe("SupabasePreguntaRepository (T-199b)", () => {
  it("guarda la pregunta del negocio, en una línea y con el tope de la columna", async () => {
    const filas: unknown[] = [];
    const db = { insertPregunta: async (row: unknown) => void filas.push(row) } as unknown as SupabaseDb;
    const repo = new SupabasePreguntaRepository(db);
    await repo.registrar("neg-1", { contacto: "573001112233", cliente: "Laura", pregunta: "  ¿la tela\n es rígida?  " });
    await repo.registrar("neg-1", { contacto: "573001112233", pregunta: "x".repeat(600) });
    await repo.registrar("neg-1", { contacto: "573001112233", pregunta: "   " });
    expect(filas[0]).toEqual({ negocio_id: "neg-1", contacto: "573001112233", cliente: "Laura", pregunta: "¿la tela es rígida?" });
    expect((filas[1] as { pregunta: string }).pregunta).toHaveLength(500);
    // Vacía no se guarda.
    expect(filas).toHaveLength(2);
  });
});
