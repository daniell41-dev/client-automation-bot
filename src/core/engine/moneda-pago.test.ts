/**
 * T-164: un negocio que acepta varias monedas pregunta en cuál va a pagar el
 * cliente, y el total sale con los precios que la dueña puso en esa moneda.
 */
import { describe, expect, it } from "vitest";
import {
  configDePago,
  leerMonedaElegida,
  monedasDePago,
  opcionesMoneda,
  preguntaMoneda,
} from "@/core/engine/moneda-pago";
import { resumenCarrito, totalPedido } from "@/core/engine/flows/pedido";
import type { BusinessConfig, CartItem } from "@/core/types";

const config = {
  name: "Streaming VE",
  currency: "VES",
  monedasExtra: ["USD", "USDT"],
  services: [
    { id: "netflix", name: "Netflix", description: "", price: 3850, preciosMoneda: { USD: 10, USDT: 10 } },
    { id: "disney", name: "Disney+", description: "", price: 3000, preciosMoneda: { USD: 8 } },
  ],
  pedidos: { enabled: true, pregunta: "¿Retira o domicilio?", opciones: ["Retiro", "Domicilio"], costoDomicilio: 500 },
  messages: {},
} as unknown as BusinessConfig;

const netflix: CartItem[] = [{ serviceId: "netflix", cantidad: 1 }];
const ambos: CartItem[] = [...netflix, { serviceId: "disney", cantidad: 1 }];

describe("monedasDePago", () => {
  it("la principal y las extras en que TODOS los productos del carrito tienen precio", () => {
    expect(monedasDePago(netflix, config, "Retiro")).toEqual(["VES", "USD", "USDT"]);
    expect(monedasDePago(ambos, config, "Retiro")).toEqual(["VES", "USD"]); // Disney no tiene precio en USDT
  });

  it("a domicilio con costo, solo la principal (el domicilio no tiene precio en otras monedas)", () => {
    expect(monedasDePago(netflix, config, "Domicilio")).toEqual(["VES"]);
  });

  it("un negocio de una sola moneda: nunca se pregunta", () => {
    expect(monedasDePago(netflix, { ...config, monedasExtra: undefined }, "Retiro")).toEqual(["VES"]);
  });
});

describe("leerMonedaElegida", () => {
  const todas = ["VES", "USD", "USDT"];
  it.each([
    ["Bs", "VES"],
    ["en bolívares", "VES"],
    ["USD", "USD"],
    ["dólares", "USD"],
    ["USDT", "USDT"],
    ["por binance", "USDT"],
  ])("«%s» → %s", (texto, moneda) => {
    expect(leerMonedaElegida(texto, todas)).toBe(moneda);
  });

  it("una moneda que no está disponible para este carrito no cuenta", () => {
    expect(leerMonedaElegida("USDT", ["VES", "USD"])).toBeUndefined();
    expect(leerMonedaElegida("hola", todas)).toBeUndefined();
  });
});

describe("configDePago", () => {
  it("en la moneda elegida, el total sale con los precios de la dueña y sin precios al mayor", () => {
    const usd = configDePago(config, "USD");
    expect(totalPedido(ambos, usd.services, usd, "Retiro")).toBe(18);
    expect(resumenCarrito(ambos, usd.services, usd, "Retiro").replace(/ /g, " ")).toContain("Total: US$ 18");
  });

  it("sin elegir, o eligiendo la principal, es la misma config", () => {
    expect(configDePago(config, undefined)).toBe(config);
    expect(configDePago(config, "VES")).toBe(config);
  });
});

describe("la pregunta", () => {
  it("dice el total en cada moneda posible, con botones", () => {
    const texto = preguntaMoneda(netflix, config, "Retiro").replace(/ /g, " ");
    expect(texto).toContain("¿En qué moneda va a pagar?");
    expect(texto).toContain("Bs. 3.850");
    expect(texto).toContain("US$ 10");
    expect(texto).toContain("10 USDT");
    expect(opcionesMoneda(["VES", "USD", "USDT"])).toEqual(["Bs", "USD", "USDT"]);
  });
});
