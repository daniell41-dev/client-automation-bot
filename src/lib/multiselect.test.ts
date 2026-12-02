import { describe, expect, it } from "vitest";
import { filtrarOpciones } from "@/lib/multiselect";

const monedas = [
  { valor: "COP", etiqueta: "Pesos colombianos (COP)" },
  { valor: "VES", etiqueta: "Bolívares (Bs)" },
  { valor: "USD", etiqueta: "Dólares (USD)" },
  { valor: "USDT", etiqueta: "USDT (Tether)" },
];

describe("filtrarOpciones (T-176)", () => {
  it("sin búsqueda, todas", () => {
    expect(filtrarOpciones(monedas, "")).toHaveLength(4);
  });

  it("busca por nombre o código, sin importar tildes ni mayúsculas", () => {
    expect(filtrarOpciones(monedas, "pesos").map((o) => o.valor)).toEqual(["COP"]);
    expect(filtrarOpciones(monedas, "bolivares").map((o) => o.valor)).toEqual(["VES"]);
    expect(filtrarOpciones(monedas, "usd").map((o) => o.valor)).toEqual(["USD", "USDT"]);
    expect(filtrarOpciones(monedas, "DÓLAR").map((o) => o.valor)).toEqual(["USD"]);
  });

  it("lo que no existe no aparece", () => {
    expect(filtrarOpciones(monedas, "yenes")).toEqual([]);
  });
});
