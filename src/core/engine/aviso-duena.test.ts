/**
 * T-212: todo aviso a la dueña trae los datos de la plantilla de Meta, para
 * llegar aunque ella no haya escrito en las últimas 24 horas.
 */

import { describe, expect, expectTypeOf, it } from "vitest";

import { avisoDuena, enUnaLinea, type AvisoDuena } from "@/core/engine/aviso-duena";
import type { OwnerNotifier } from "@/core/handle";
import type { BusinessConfig } from "@/core/types";

const config = { name: "Jeans de prueba", notifyPhoneNumber: "573159998877" } as BusinessConfig;

describe("avisoDuena (T-212)", () => {
  it("lleva el texto completo y la plantilla de aviso con negocio y resumen en una línea", () => {
    const a = avisoDuena(config, "❓ Línea 1\nLínea 2", "un cliente preguntó\nalgo")!;
    expect(a).toEqual({
      to: "573159998877",
      text: "❓ Línea 1\nLínea 2",
      plantilla: "aviso",
      plantillaParams: ["Jeans de prueba", "un cliente preguntó · algo"],
    });
  });

  it("sin número de Notificaciones no hay aviso", () => {
    expect(avisoDuena({ ...config, notifyPhoneNumber: undefined }, "x", "y")).toBeUndefined();
  });

  it("enUnaLinea quita saltos y corta lo muy largo (Meta rechaza parámetros así)", () => {
    expect(enUnaLinea("a\n\nb\tc")).toBe("a · b c");
    expect(enUnaLinea("x".repeat(20), 10)).toHaveLength(10);
  });

  it("la interfaz de avisos solo acepta un AvisoDuena: un aviso sin plantilla no compila", () => {
    // Esta comprobación la hace `tsc`: si alguien vuelve a aceptar un mensaje
    // cualquiera, el tipo deja de ser igual y la revisión de tipos falla.
    expectTypeOf<Parameters<OwnerNotifier["send"]>[0]>().toEqualTypeOf<AvisoDuena>();
  });
});
