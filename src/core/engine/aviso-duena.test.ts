/**
 * T-212: todo aviso a la dueña trae los datos de la plantilla de Meta, para
 * llegar aunque ella no haya escrito en las últimas 24 horas.
 */

import { describe, expect, expectTypeOf, it } from "vitest";

import { avisoDuena, clienteParaAviso, enUnaLinea, type AvisoDuena } from "@/core/engine/aviso-duena";
import type { OwnerNotifier } from "@/core/handle";
import type { BusinessConfig } from "@/core/types";

const config = { name: "Jeans de prueba", notifyPhoneNumber: "573159998877" } as BusinessConfig;

describe("avisoDuena (T-212)", () => {
  const laura = { contact: "573001234567", name: "Laura Pérez" };

  it("lleva el texto completo y la plantilla con negocio, cliente y motivo, cada uno en una línea", () => {
    const a = avisoDuena(config, "❓ Línea 1\nLínea 2", laura, "preguntó algo\nque no sabe")!;
    expect(a).toEqual({
      to: "573159998877",
      text: "❓ Línea 1\nLínea 2",
      plantilla: "aviso",
      // Tres datos, como la plantilla aprobada en Meta: si el número cambia, el envío falla.
      plantillaParams: ["Jeans de prueba", "Laura Pérez · 573001234567", "preguntó algo · que no sabe"],
    });
  });

  it("sin número de Notificaciones no hay aviso", () => {
    expect(avisoDuena({ ...config, notifyPhoneNumber: undefined }, "x", laura, "y")).toBeUndefined();
  });

  it("el cliente va siempre con su número, para que la dueña le escriba desde la notificación", () => {
    expect(clienteParaAviso(laura)).toBe("Laura Pérez · 573001234567");
    expect(clienteParaAviso({ contact: "+57 300 123 4567" })).toBe("573001234567");
    // En Instagram el contacto es un id interno: no se muestra como teléfono.
    expect(clienteParaAviso({ contact: "17841400000000", name: "Laura", channel: "instagram" })).toBe("Laura (por Instagram)");
    expect(clienteParaAviso({ contact: "17841400000000", channel: "instagram" })).toBe("un cliente de Instagram");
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
