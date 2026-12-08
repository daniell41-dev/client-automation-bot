import { describe, expect, it } from "vitest";

import { agregarRespuestaAlConocimiento, MAX_RESPUESTA } from "@/core/engine/preguntas";

describe("T-199b: la respuesta de la dueña queda en la información del negocio", () => {
  it("se suma al final, como pregunta y respuesta", () => {
    const k = agregarRespuestaAlConocimiento("Somos fabricantes de jeans.", "¿la tela es rígida?", "Sí, el jean de prueba es rígido, 100% algodón.");
    expect(k).toBe("Somos fabricantes de jeans.\n\nPregunta de un cliente: «¿la tela es rígida?». Respuesta: Sí, el jean de prueba es rígido, 100% algodón.");
  });

  it("sin información previa, queda sola; y una respuesta muy larga se corta", () => {
    expect(agregarRespuestaAlConocimiento(undefined, "¿hacen envíos?", "Sí")).toBe("Pregunta de un cliente: «¿hacen envíos?». Respuesta: Sí");
    const larga = agregarRespuestaAlConocimiento("", "x", "a".repeat(MAX_RESPUESTA + 50));
    expect(larga.endsWith("a".repeat(MAX_RESPUESTA))).toBe(true);
    expect(larga.length).toBeLessThan(MAX_RESPUESTA + 60);
  });
});
