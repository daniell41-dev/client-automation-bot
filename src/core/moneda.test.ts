import { describe, expect, it } from "vitest";
import { esMonedaPrincipal, formatoPrecio, MONEDAS_PRINCIPALES } from "@/core/moneda";

const sinNbsp = (t: string) => t.replace(/ /g, " ");

describe("formatoPrecio", () => {
  it("pesos colombianos, como siempre", () => {
    expect(sinNbsp(formatoPrecio(129900, "COP", "es-CO"))).toBe("$ 129.900");
  });

  it("T-153: bolívares como los escribe la gente en Venezuela («Bs. 3.850»), no «VES 3.850» ni el viejo «Bs.S»", () => {
    expect(formatoPrecio(3850, "VES", "es-CO")).toBe("Bs. 3.850");
    expect(formatoPrecio(3850, "VES", "es-VE")).toBe("Bs. 3.850");
  });

  it("una moneda que Intl no conoce no rompe nada", () => {
    expect(formatoPrecio(10, "XYZW")).toBe("10 XYZW");
  });
});

describe("monedas principales (T-162)", () => {
  it("pesos, bolívares y dólares; nada más", () => {
    expect(MONEDAS_PRINCIPALES).toEqual(["COP", "VES", "USD"]);
    expect(esMonedaPrincipal("VES")).toBe(true);
    expect(esMonedaPrincipal("USDT")).toBe(false);
    expect(esMonedaPrincipal(undefined)).toBe(false);
  });

  it("los dólares se escriben con US$ para no confundirlos con pesos", () => {
    expect(formatoPrecio(10, "USD", "es-CO").replace(/\u00a0/g, " ")).toBe("US$ 10");
  });
});
