import { describe, expect, it } from "vitest";

import { esProblema, porcentaje, resumirTurnos, type FilaTurno } from "@/core/ia/resumen-turnos";

const base: FilaTurno = { modo: "agente", motivo_fallback: null, bloqueos: [], reemplazada: false, tokens_in: 5000, ms: 2000 };

describe("resumen de turnos (T-237)", () => {
  it("un turno es problema si la IA falló, si el filtro la frenó o si el código cambió su texto", () => {
    expect(esProblema(base)).toBe(false);
    expect(esProblema({ ...base, modo: "guiado", motivo_fallback: "la IA no devolvió un turno válido" })).toBe(true);
    expect(esProblema({ ...base, bloqueos: ["precio_inventado"] })).toBe(true);
    expect(esProblema({ ...base, reemplazada: true })).toBe(true);
    // Un guiado elegido por el negocio (sin motivo) no es una falla.
    expect(esProblema({ ...base, modo: "guiado", reemplazada: true })).toBe(false);
  });

  it("promedia tokens y demora solo sobre los turnos con IA", () => {
    const r = resumirTurnos([
      base,
      { ...base, tokens_in: 6000, ms: 4000, bloqueos: ["descuento_inventado"] },
      { ...base, modo: "guiado", motivo_fallback: "timeout", tokens_in: 0, ms: 5 },
    ]);
    expect(r).toEqual({ total: 3, conIa: 2, fallas: 1, frenadas: 1, tokensPromedio: 5500, msPromedio: 3000 });
    expect(resumirTurnos([])).toEqual({ total: 0, conIa: 0, fallas: 0, frenadas: 0, tokensPromedio: 0, msPromedio: 0 });
  });

  it("porcentaje redondea y no divide por cero", () => {
    expect(porcentaje(1, 3)).toBe("33 %");
    expect(porcentaje(0, 0)).toBe("—");
  });
});
