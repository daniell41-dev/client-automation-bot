import { describe, expect, it } from "vitest";

import { medidaReducida } from "@/lib/reducir-imagen";

describe("T-203: medidaReducida", () => {
  it("deja el lado mayor en 1080 y mantiene la proporción", () => {
    expect(medidaReducida(4000, 3000)).toEqual({ ancho: 1080, alto: 810 });
    expect(medidaReducida(3000, 4000)).toEqual({ ancho: 810, alto: 1080 });
  });

  it("una foto ya chica no se agranda", () => {
    expect(medidaReducida(800, 600)).toEqual({ ancho: 800, alto: 600 });
  });
});
