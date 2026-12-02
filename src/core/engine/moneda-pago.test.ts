/**
 * T-164/T-166: un negocio que acepta varias monedas muestra el total en cada
 * una (con los precios que puso la dueña) y la moneda en que pagó el cliente
 * sale de su comprobante.
 */
import { describe, expect, it } from "vitest";
import {
  configDePago,
  leerMonedaElegida,
  monedaDelComprobante,
  monedasDePago,
  resumenDelPedido,
  totalesPorMoneda,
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

describe("totales en cada moneda (T-166)", () => {
  const sinNbsp = (t: string) => t.replace(/\u00a0/g, " ");

  it("el total del carrito en cada moneda posible, la principal primero", () => {
    expect(totalesPorMoneda(ambos, config, "Retiro")).toEqual([
      { moneda: "VES", total: 6850 },
      { moneda: "USD", total: 18 },
    ]);
  });

  it("el resumen trae el total en todas las monedas; las líneas van en la principal", () => {
    const texto = sinNbsp(resumenDelPedido(netflix, config, "Retiro", undefined));
    expect(texto).toContain("1x Netflix — Bs. 3.850");
    expect(texto.endsWith("Total:\n• Bolívares: Bs. 3.850\n• Dólares: US$ 10\n• USDT: 10 USDT")).toBe(true);
  });

  it("si el cliente dijo en qué moneda paga, el resumen sale solo en esa", () => {
    const texto = sinNbsp(resumenDelPedido(netflix, config, "Retiro", "USD"));
    expect(texto).toContain("Total: US$ 10");
    expect(texto).not.toContain("Bs.");
  });

  it("con una sola moneda posible (a domicilio con costo), el resumen de siempre", () => {
    const texto = resumenDelPedido(netflix, config, "Domicilio", undefined);
    expect(texto).toBe(resumenCarrito(netflix, config.services, config, "Domicilio"));
  });
});

describe("monedaDelComprobante (T-166)", () => {
  const totales = [
    { moneda: "VES", total: 3850 },
    { moneda: "USD", total: 10 },
    { moneda: "USDT", total: 10 },
  ];

  it("la moneda que leyó la IA, si es una de las del pedido", () => {
    expect(monedaDelComprobante({ monto: 10, moneda: "USDT" }, totales)).toBe("USDT");
    expect(monedaDelComprobante({ monto: 3850, moneda: "VES" }, totales)).toBe("VES");
  });

  it("dólares y USDT se cruzan si el pedido solo admite uno de los dos", () => {
    expect(monedaDelComprobante({ monto: 10, moneda: "USDT" }, totales.slice(0, 2))).toBe("USD");
  });

  it("sin moneda leída, la del total que coincide con el monto", () => {
    expect(monedaDelComprobante({ monto: 3850 }, totales)).toBe("VES");
    expect(monedaDelComprobante({ monto: 10 }, totales)).toBe("USD");
  });

  it("una moneda que el pedido no admite, o un monto que no coincide con ningún total: no se sabe", () => {
    expect(monedaDelComprobante({ monto: 50000, moneda: "COP" }, totales)).toBeUndefined();
    expect(monedaDelComprobante({ monto: 7 }, totales)).toBeUndefined();
    expect(monedaDelComprobante({}, totales)).toBeUndefined();
  });
});

describe("T-172: los pesos en el total no se confunden con dólares", () => {
  it("«$ 1 COP» en un negocio en bolívares", () => {
    const conPesos = {
      ...config,
      monedasExtra: ["USD", "COP"],
      services: [{ id: "netflix", name: "Netflix", description: "", price: 3850, preciosMoneda: { USD: 10, COP: 1 } }],
    } as unknown as BusinessConfig;
    const texto = resumenDelPedido(netflix, conPesos, "Retiro", undefined).replace(/\u00a0/g, " ");
    expect(texto.endsWith("Total:\n• Bolívares: Bs. 3.850\n• Dólares: US$ 10\n• Pesos: $ 1 COP")).toBe(true);
  });
});
