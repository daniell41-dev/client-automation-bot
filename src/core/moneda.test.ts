import { describe, expect, it } from "vitest";
import {
  esMonedaPrincipal,
  formatoPrecio,
  formatoPrecioEntre,
  nombreMoneda,
  leerMonedaComprobante,
  MONEDAS_PRINCIPALES,
  monedasEquivalentes,
  monedasExtraDe,
  simboloMoneda,
} from "@/core/moneda";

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

describe("monedas extra (T-163)", () => {
  it("USDT se escribe «10 USDT» (no es una moneda oficial)", () => {
    expect(formatoPrecio(10, "USDT")).toBe("10 USDT");
  });

  it("las extras no repiten la principal ni inventan monedas", () => {
    expect(monedasExtraDe("VES", ["USD", "VES", "USDT", "USD", "EUR"])).toEqual(["USD", "USDT"]);
    expect(monedasExtraDe("COP", undefined)).toEqual([]);
  });

  it("el símbolo del campo de precio", () => {
    expect(simboloMoneda("VES")).toBe("Bs.");
    expect(simboloMoneda("COP")).toBe("$");
  });
});

describe("centavos y monedas del comprobante (T-165)", () => {
  it("dólares, USDT y bolívares muestran los centavos cuando los hay; los pesos nunca", () => {
    expect(sinNbsp(formatoPrecio(9.99, "USD", "es-CO"))).toBe("US$ 9,99");
    expect(sinNbsp(formatoPrecio(10, "USD", "es-CO"))).toBe("US$ 10");
    expect(formatoPrecio(10.5, "USDT", "es-CO")).toBe("10,50 USDT");
    expect(formatoPrecio(3850.5, "VES", "es-CO")).toBe("Bs. 3.850,50");
    expect(sinNbsp(formatoPrecio(129900.4, "COP", "es-CO"))).toBe("$ 129.900");
  });

  it("dólares y USDT cuentan como la misma moneda al comparar un comprobante", () => {
    expect(monedasEquivalentes("USD", "USDT")).toBe(true);
    expect(monedasEquivalentes("USDT", "USDT")).toBe(true);
    expect(monedasEquivalentes("VES", "USD")).toBe(false);
    expect(monedasEquivalentes("COP", "VES")).toBe(false);
  });

  it("lee la moneda como la escribe un modelo o un comprobante; una que no conoce queda sin leer", () => {
    expect(leerMonedaComprobante("VES")).toBe("VES");
    expect(leerMonedaComprobante("bs.")).toBe("VES");
    expect(leerMonedaComprobante("Bs")).toBe("VES");
    expect(leerMonedaComprobante("usdt")).toBe("USDT");
    expect(leerMonedaComprobante("US$")).toBe("USD");
    expect(leerMonedaComprobante("cop")).toBe("COP");
    expect(leerMonedaComprobante("EUR")).toBeUndefined();
    expect(leerMonedaComprobante(undefined)).toBeUndefined();
    expect(leerMonedaComprobante(42)).toBeUndefined();
  });
});

describe("pesos sin confundirlos con dólares (T-172)", () => {
  it("en un negocio que no es en pesos, los pesos llevan «COP»: «$ 1» solo parecía un dólar", () => {
    expect(sinNbsp(formatoPrecioEntre(1, "COP", "VES"))).toBe("$ 1 COP");
    expect(sinNbsp(formatoPrecioEntre(10, "USD", "VES"))).toBe("US$ 10");
    expect(formatoPrecioEntre(3850, "VES", "VES")).toBe("Bs. 3.850");
  });

  it("en un negocio en pesos, los pesos se escriben como siempre", () => {
    expect(sinNbsp(formatoPrecioEntre(79900, "COP", "COP"))).toBe("$ 79.900");
  });

  it("el nombre de cada moneda, para que la IA sepa de cuál habla", () => {
    expect(nombreMoneda("COP")).toBe("pesos colombianos");
    expect(nombreMoneda("USD")).toBe("dólares");
    expect(nombreMoneda("VES")).toBe("bolívares");
    expect(nombreMoneda("USDT")).toBe("USDT");
  });
});
