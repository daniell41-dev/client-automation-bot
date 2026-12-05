import { describe, expect, it } from "vitest";

import { textoConsultaDuena } from "@/core/engine/consulta-tienda";
import type { BusinessConfig } from "@/core/types";

const config = { name: "Jeans de prueba" } as BusinessConfig;

describe("textoConsultaDuena (T-199)", () => {
  it("dice qué preguntó el cliente, cómo responderle y que puede cargar el dato", () => {
    const t = textoConsultaDuena(config, { contact: "573001234567", name: "Laura" }, "¿la tela del jean de prueba es rígida?");
    expect(t).toContain("Jeans de prueba");
    expect(t).toContain("Cliente: Laura");
    expect(t).toContain("«¿la tela del jean de prueba es rígida?»");
    expect(t).toContain("https://wa.me/573001234567");
    expect(t).toContain("descripción del producto");
  });

  it("en Instagram no arma un link de WhatsApp", () => {
    const t = textoConsultaDuena(config, { contact: "17841400000", channel: "instagram" }, "¿qué medidas tiene?");
    expect(t).not.toContain("wa.me");
    expect(t).toContain("Instagram");
  });
});
