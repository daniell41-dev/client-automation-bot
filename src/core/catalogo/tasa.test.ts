import { describe, expect, it } from "vitest";
import { aplicarTasa, precioConTasa } from "@/core/catalogo/tasa";
import type { BusinessConfig } from "@/core/types";

const tienda = {
  currency: "VES",
  monedasExtra: ["USD", "USDT"],
  tasaDolar: 385.4,
  services: [
    { id: "netflix", name: "Netflix", description: "", price: 3000, preciosMoneda: { USD: 10, USDT: 12 } },
    { id: "spotify", name: "Spotify", description: "", price: 1500 },
  ],
} as unknown as BusinessConfig;

describe("precioConTasa (T-177)", () => {
  it("precio en dólares por la tasa, redondeado al entero", () => {
    expect(precioConTasa(10, 385.4)).toBe(3854);
    expect(precioConTasa(9.99, 385)).toBe(3846);
  });
});

describe("aplicarTasa (T-177)", () => {
  it("el precio en la moneda principal sale del precio en dólares y la tasa del día", () => {
    const r = aplicarTasa(tienda);
    expect(r.services[0].price).toBe(3854);
    // El USDT tiene precio propio: la tasa no lo toca.
    expect(r.services[0].preciosMoneda?.USDT).toBe(12);
  });

  it("un producto sin precio en dólares conserva el precio que puso la dueña", () => {
    expect(aplicarTasa(tienda).services[1].price).toBe(1500);
  });

  it("sin tasa, o en un negocio en dólares, no cambia nada", () => {
    const sinTasa = { ...tienda, tasaDolar: undefined } as BusinessConfig;
    expect(aplicarTasa(sinTasa)).toBe(sinTasa);
    const enDolares = { ...tienda, currency: "USD" } as BusinessConfig;
    expect(aplicarTasa(enDolares)).toBe(enDolares);
  });

  it("si el negocio ya no acepta dólares, la tasa no se aplica (el precio en dólares quedó viejo)", () => {
    const sinDolares = { ...tienda, monedasExtra: ["USDT"] } as BusinessConfig;
    expect(aplicarTasa(sinDolares).services[0].price).toBe(3000);
  });
});
