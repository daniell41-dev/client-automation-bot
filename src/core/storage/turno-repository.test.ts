import { describe, expect, it } from "vitest";

import { armarTurno, medirUso, recortarTexto } from "@/core/storage/turno-repository";
import type { AiUsageEntry, AiUsageRepository } from "@/core/storage/usage-repository";

describe("registro de turnos (T-237)", () => {
  it("recorta un texto largo al tope de su columna y quita los espacios de los bordes", () => {
    expect(recortarTexto("  hola  ", 10)).toBe("hola");
    const largo = recortarTexto("x".repeat(30), 10);
    expect(largo).toHaveLength(10);
    expect(largo.endsWith("…")).toBe(true);
  });

  it("medirUso suma el gasto del turno y sigue reportándolo a uso_ia igual", async () => {
    const reportadas: AiUsageEntry[] = [];
    const base: AiUsageRepository = {
      async registrar(e) {
        reportadas.push(e);
      },
      async consultasDesde() {
        return 7;
      },
    };
    const medidor = medirUso(base);
    await medidor.repo.registrar({ negocio: "n1", proveedor: "gemini", llamadas: 1, tokensIn: 5000, tokensOut: 60 });
    // Una llamada que falló y pasó al siguiente proveedor también cuenta.
    await medidor.repo.registrar({ negocio: "n1", proveedor: "groq", llamadas: 1 });
    await medidor.repo.registrar({ negocio: "n1", proveedor: "ninguno", fallbacks: 1 });
    expect(medidor.total).toEqual({ llamadas: 2, tokensIn: 5000, tokensOut: 60 });
    expect(reportadas).toHaveLength(3);
    expect(await medidor.repo.consultasDesde("n1", "2026-12-01")).toBe(7);
  });

  it("armarTurno junta las respuestas y deja a la vista una foto o una nota de voz sin texto", () => {
    const uso = { llamadas: 1, tokensIn: 5500, tokensOut: 66 };
    const turno = armarTurno({
      negocio: "uuid-1",
      mensaje: { from: "573001112233", channel: "whatsapp", text: "¿tienen la R0133?" },
      resultado: {
        messages: [{ text: "Sí, la tenemos." }, { text: "" }, { text: "Aquí está el catálogo" }],
        modo: "agente",
        diagnostico: { acciones: ["elegir_servicio"], bloqueos: [], reemplazada: false },
      },
      modelo: "gemini-3.6-flash",
      uso,
      ms: 1234,
    });
    expect(turno).toEqual({
      negocio: "uuid-1",
      contacto: "573001112233",
      canal: "whatsapp",
      mensaje: "¿tienen la R0133?",
      respuesta: "Sí, la tenemos.\nAquí está el catálogo",
      modo: "agente",
      modelo: "gemini-3.6-flash",
      diagnostico: { acciones: ["elegir_servicio"], bloqueos: [], reemplazada: false },
      llamadas: 1,
      tokensIn: 5500,
      tokensOut: 66,
      ms: 1234,
    });

    const sinIa = { llamadas: 0, tokensIn: 0, tokensOut: 0 };
    const foto = armarTurno({
      negocio: "uuid-1",
      mensaje: { from: "57300", channel: "whatsapp", text: "", image: { mediaId: "m1" } },
      resultado: { messages: [], modo: "guiado", motivoFallback: "la IA no devolvió un turno válido" },
      uso: sinIa,
      ms: 10,
    });
    expect(foto.mensaje).toBe("[foto]");
    expect(foto.respuesta).toBe("");
    expect(foto.motivoFallback).toBe("la IA no devolvió un turno válido");
    expect(foto.modelo).toBeUndefined();
    const audio = armarTurno({
      negocio: "uuid-1",
      mensaje: { from: "57300", channel: "whatsapp", text: "", audio: { mediaId: "a1" } },
      resultado: { messages: [{ text: "ok" }], modo: "guiado" },
      uso: sinIa,
      ms: 10,
    });
    expect(audio.mensaje).toBe("[nota de voz]");
  });
});
