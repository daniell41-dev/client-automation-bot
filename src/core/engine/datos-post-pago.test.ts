import { describe, expect, it } from "vitest";
import { esperandoDatosPostPago, iniciarDatosPostPago, registrarDatoPostPago } from "@/core/engine/datos-post-pago";
import type { BusinessConfig, Lead } from "@/core/types";

const config = {
  name: "Tienda virtual",
  datosPostPago: [
    { etiqueta: "Perfil", pregunta: "Envíeme el nombre para su perfil." },
    { etiqueta: "Código", pregunta: "Y un código de 4 números para su perfil 📲", codigo4: true },
  ],
} as unknown as BusinessConfig;
const ahora = new Date("2026-11-29T15:00:00.000Z");
const lead = (): Lead => ({ id: "l1", contact: "584125550101", name: "Carla" }) as unknown as Lead;

describe("datos después del pago (T-154)", () => {
  it("al aprobar, arranca con la primera pregunta de la dueña", () => {
    const l = lead();
    expect(iniciarDatosPostPago(l, config, 12, ahora)).toBe("Envíeme el nombre para su perfil.");
    expect(l.datosPostPago).toEqual({ pedido: 12, desde: ahora.toISOString(), respuestas: [] });
    expect(esperandoDatosPostPago(l, config, ahora)).toBe(true);
  });

  it("un negocio sin preguntas no arranca nada", () => {
    const l = lead();
    expect(iniciarDatosPostPago(l, { ...config, datosPostPago: undefined } as BusinessConfig, 12, ahora)).toBeUndefined();
    expect(l.datosPostPago).toBeUndefined();
  });

  it("pregunta una por una y al final arma el aviso para la dueña", () => {
    const l = lead();
    iniciarDatosPostPago(l, config, 12, ahora);
    expect(registrarDatoPostPago(l, config, " Carla ")).toEqual({ tipo: "siguiente", texto: "Y un código de 4 números para su perfil 📲" });
    const fin = registrarDatoPostPago(l, config, "el código es 4821");
    expect(fin.tipo).toBe("completo");
    if (fin.tipo !== "completo") return;
    expect(fin.texto).toBe("¡Listo! Ya le pasé sus datos a Tienda virtual 🙌");
    expect(fin.aviso).toBe("📲 Tienda virtual: el pedido #12 de Carla mandó sus datos:\n• Perfil: Carla\n• Código: 4821");
    expect(esperandoDatosPostPago(l, config, ahora)).toBe(false);
  });

  it("un código que no son 4 números se vuelve a pedir, sin avanzar", () => {
    const l = lead();
    iniciarDatosPostPago(l, config, 12, ahora);
    registrarDatoPostPago(l, config, "Carla");
    for (const malo of ["12345", "abc", "12"]) {
      const r = registrarDatoPostPago(l, config, malo);
      expect(r.tipo).toBe("invalida");
      expect(r.texto).toContain("4 números");
    }
    expect(l.datosPostPago?.respuestas).toEqual(["Carla"]);
  });

  it("pasadas 48 horas ya no se espera: el siguiente mensaje sigue la conversación normal", () => {
    const l = lead();
    iniciarDatosPostPago(l, config, 12, ahora);
    expect(esperandoDatosPostPago(l, config, new Date(ahora.getTime() + 49 * 3600_000))).toBe(false);
  });
});
