import { describe, expect, it } from "vitest";
import { precioParaZona } from "@/lib/precio-por-pais";

describe("precioParaZona (T-170)", () => {
  it("en Colombia, el precio en pesos", () => {
    expect(precioParaZona("America/Bogota", "$79.900", "US$ 20")).toBe("$79.900");
  });

  it("fuera de Colombia, el precio en dólares", () => {
    expect(precioParaZona("America/Caracas", "$79.900", "US$ 20")).toBe("US$ 20");
    expect(precioParaZona("Europe/Madrid", "$79.900", "US$ 20")).toBe("US$ 20");
  });

  it("sin saber la zona (lo que arma el servidor), o sin precio en dólares, el de Colombia", () => {
    expect(precioParaZona(undefined, "$79.900", "US$ 20")).toBe("$79.900");
    expect(precioParaZona("America/Caracas", "$79.900", null)).toBe("$79.900");
  });
});
