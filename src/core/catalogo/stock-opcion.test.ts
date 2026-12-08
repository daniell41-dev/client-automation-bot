import { describe, expect, it } from "vitest";
import {
  cambiarStockDeOpcion,
  claveStock,
  conStockPorOpcion,
  conStockReal,
  filasDeStock,
  lineasDeStock,
  nombresDeFaltantes,
  opcionesAgotadas,
  stockPorOpcionDe,
} from "@/core/catalogo/stock-opcion";
import { servicesSchema } from "@/core/config-schema";
import type { BusinessConfig, Service } from "@/core/types";

const jean: Service = {
  id: "ref-z1",
  name: "Jean recto",
  description: "",
  price: 75000,
  detalles: [{ nombre: "Talla", opciones: ["6", "8", "10"] }],
  stockPorOpcion: { "6": 0, "8": 1, "10": 3 },
  stock: 4,
};
const correa: Service = { id: "correa", name: "Correa", description: "", price: 20000, stock: 5 };

describe("unidades por talla (T-179)", () => {
  it("la clave de una talla es id::talla, sin tildes ni mayúsculas", () => {
    expect(claveStock("ref-z1")).toBe("ref-z1");
    expect(claveStock("ref-z1", " Única ")).toBe("ref-z1::unica");
  });

  it("el total pasa a ser la suma de las tallas, y se quitan las que ya no existen", () => {
    const r = conStockPorOpcion({ ...jean, stock: 99, stockPorOpcion: { "6": 2, "8": 1, "16": 5 } });
    // T-201: la 10 quedó vacía, así que vale 0.
    expect(r.stockPorOpcion).toEqual({ "6": 2, "8": 1, "10": 0 });
    expect(r.stock).toBe(3);
    expect(servicesSchema.safeParse([r]).success).toBe(true);
  });

  it("con talla Y color no aplica: el mapa se quita y el total queda como estaba", () => {
    const dos: Service = { ...jean, detalles: [...jean.detalles!, { nombre: "Color", opciones: ["Azul"] }] };
    expect(stockPorOpcionDe(dos)).toBeUndefined();
    const r = conStockPorOpcion(dos);
    expect(r).not.toHaveProperty("stockPorOpcion");
    expect(r.stock).toBe(4);
  });

  it("al guardar se fija el total y una fila por talla", () => {
    expect(filasDeStock(jean)).toEqual([
      { clave: "ref-z1", stock: 4 },
      { clave: "ref-z1::6", stock: 0 },
      { clave: "ref-z1::8", stock: 1 },
      { clave: "ref-z1::10", stock: 3 },
    ]);
    expect(filasDeStock(correa)).toEqual([{ clave: "correa", stock: 5 }]);
  });

  it("un carrito descuenta el total del producto y la talla de cada línea", () => {
    const lineas = lineasDeStock(
      [
        { serviceId: "ref-z1", cantidad: 1, variante: "8" },
        { serviceId: "ref-z1", cantidad: 2, variante: "10" },
        { serviceId: "correa", cantidad: 1 },
      ],
      [jean, correa],
    );
    expect(lineas).toEqual([
      { serviceId: "ref-z1", cantidad: 3 },
      { serviceId: "ref-z1::8", cantidad: 1 },
      { serviceId: "ref-z1::10", cantidad: 2 },
      { serviceId: "correa", cantidad: 1 },
    ]);
  });

  it("una línea sin talla todavía solo descuenta el total", () => {
    expect(lineasDeStock([{ serviceId: "ref-z1", cantidad: 1 }], [jean])).toEqual([{ serviceId: "ref-z1", cantidad: 1 }]);
  });

  it("T-201: una talla vacía cuenta como agotada (la talla 6 de la demo)", () => {
    // La dueña escribió 8 y 10 y dejó la 6 en blanco porque no había.
    const sinLa6: Service = { ...jean, stockPorOpcion: { "8": 2, "10": 20 } };
    expect(stockPorOpcionDe(sinLa6)).toEqual({ "6": 0, "8": 2, "10": 20 });
    expect(opcionesAgotadas(sinLa6)).toEqual(["6"]);
    expect(filasDeStock(conStockPorOpcion(sinLa6))).toContainEqual({ clave: "ref-z1::6", stock: 0 });
    // Pedir la 6 descuenta su fila, que está en 0: el inventario la rechaza.
    expect(lineasDeStock([{ serviceId: "ref-z1", cantidad: 1, variante: "6" }], [sinLa6])).toContainEqual({
      serviceId: "ref-z1::6",
      cantidad: 1,
    });
  });

  it("T-201: sin ningún número escrito, el producto no se controla por talla", () => {
    expect(stockPorOpcionDe({ ...jean, stockPorOpcion: {} })).toBeUndefined();
  });

  it("al cliente se le nombra la talla que se acabó, no el producto entero", () => {
    expect(nombresDeFaltantes(["ref-z1", "ref-z1::6", "correa"], [jean, correa])).toEqual(["Jean recto (talla 6)", "Correa"]);
  });

  it("las tallas en 0 se listan para que la IA no las ofrezca", () => {
    expect(opcionesAgotadas(jean)).toEqual(["6"]);
    expect(opcionesAgotadas(correa)).toEqual([]);
  });

  it("Zod rechaza unidades negativas", () => {
    expect(servicesSchema.safeParse([{ ...jean, stockPorOpcion: { "6": -1 } }]).success).toBe(false);
  });

  it("al escribir las unidades de una talla, el total se recalcula; sin ninguna, vuelve al total a mano", () => {
    expect(cambiarStockDeOpcion(jean, "6", 2)).toEqual({ stockPorOpcion: { "6": 2, "8": 1, "10": 3 }, stock: 6 });
    const soloUna: Service = { ...jean, stockPorOpcion: { "8": 1 }, stock: 1 };
    expect(cambiarStockDeOpcion(soloUna, "8", undefined)).toEqual({ stockPorOpcion: undefined, stock: 1 });
  });
});

describe("guardar el Catálogo no pisa el inventario real (T-190)", () => {
  it("solo fija las tallas cuyo número escrito cambió o son nuevas", async () => {
    const { filasQueCambiaron } = await import("@/core/catalogo/stock-opcion");
    const cambiado: Service = { ...jean, stockPorOpcion: { "6": 0, "8": 5, "10": 3 }, stock: 8 };
    expect(filasQueCambiaron([jean], [cambiado])).toEqual([
      { clave: "ref-z1", stock: 8 },
      { clave: "ref-z1::8", stock: 5 },
    ]);
  });

  it("cambiar solo el precio no toca ninguna unidad", async () => {
    const { filasQueCambiaron } = await import("@/core/catalogo/stock-opcion");
    expect(filasQueCambiaron([jean, correa], [{ ...jean, price: 80000 }, correa])).toEqual([]);
  });

  it("un producto nuevo fija todas sus filas", async () => {
    const { filasQueCambiaron } = await import("@/core/catalogo/stock-opcion");
    expect(filasQueCambiaron([], [correa])).toEqual([{ clave: "correa", stock: 5 }]);
  });
});

describe("T-201: la IA no puede anotar una talla agotada", () => {
  it("si declara la talla vacía, no entra al carrito y se le dice cuáles hay", async () => {
    const { runAgentTurn } = await import("@/core/ai/agent");
    const config = {
      slug: "jeans",
      name: "Jeans",
      currency: "COP",
      services: [{ ...jean, modo: "pedido", stockPorOpcion: { "8": 2, "10": 20 } }],
      messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
      followUps: [],
    } as unknown as Parameters<typeof runAgentTurn>[2];
    const ia = {
      async enhance(ctx: { draftResponse: string }) {
        return ctx.draftResponse;
      },
      async extractDateTime() {
        return null;
      },
      async interpret() {
        return null;
      },
      async runAgent() {
        return {
          respuesta: "¡Listo! Le anoté 1 en talla 6.",
          acciones: [{ tipo: "guardar_cantidad" as const, servicioId: "ref-z1", cantidad: 1, variante: "6" }],
        };
      },
    } as unknown as Parameters<typeof runAgentTurn>[3];
    const now = new Date("2026-12-07T20:00:00.000Z");
    const r = await runAgentTurn(
      null,
      { channel: "mock", businessSlug: "jeans", from: "573000000001", text: "Dame una talla 6", timestamp: now.toISOString() },
      config,
      ia,
      { name: "Ana", tone: "cálida", language: "español" },
      [],
      now,
    );
    expect(r!.lead.items ?? []).toEqual([]);
    expect(r!.messages[0].text).toBe("La talla 6 del Jean recto está agotada. Tenemos: 8 y 10. ¿Cuál le sirve?");
  });
});

describe("T-198: conStockReal (lo que queda después de las ventas)", () => {
  const jean = {
    id: "jean",
    name: "Jean",
    description: "",
    price: 10,
    modo: "pedido" as const,
    variantes: { nombre: "Talla", opciones: ["6", "8", "10"] },
    stockPorOpcion: { "6": 0, "8": 2, "10": 20 },
    stock: 22,
  };
  const config = { slug: "j", name: "J", currency: "COP", services: [jean, { id: "x", name: "Sin tallas", description: "", price: 1 }] } as unknown as BusinessConfig;

  it("usa lo que queda en el inventario; lo que no tiene fila queda como lo escribió la dueña", async () => {
    const inventario = { getStock: async () => ({ "jean::8": 0, "jean::10": 18 }) };
    const r = await conStockReal(config, inventario, "neg");
    expect(r.services[0].stockPorOpcion).toEqual({ "6": 0, "8": 0, "10": 18 });
    expect(r.services[0].stock).toBe(18);
    expect(opcionesAgotadas(r.services[0])).toEqual(["6", "8"]);
    // El catálogo guardado no cambia.
    expect(config.services[0].stockPorOpcion).toEqual({ "6": 0, "8": 2, "10": 20 });
  });

  it("pide el inventario en tandas (cientos de tallas no caben en una consulta)", async () => {
    const muchos = { ...config, services: Array.from({ length: 60 }, (_, i) => ({ ...jean, id: `j${i}` })) } as unknown as BusinessConfig;
    const pedidas: number[] = [];
    await conStockReal(muchos, { getStock: async (_n: string, claves: string[]) => (pedidas.push(claves.length), {}) }, "neg");
    expect(pedidas.reduce((a, b) => a + b, 0)).toBe(180);
    expect(Math.max(...pedidas)).toBeLessThanOrEqual(150);
  });

  it("si el inventario falla, la IA ve el catálogo como estaba", async () => {
    const r = await conStockReal(config, { getStock: async () => Promise.reject(new Error("caído")) }, "neg");
    expect(r).toBe(config);
  });
});
