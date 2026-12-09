import { describe, expect, it } from "vitest";
import {
  cambiarStockDeOpcion,
  claveStock,
  conStockPorOpcion,
  conStockReal,
  filasDeStock,
  guardarUnidades,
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

describe("guardar el Catálogo no pisa el inventario real (T-190/T-224)", () => {
  // T-224: ya no se compara con el número guardado en la config (que ya no
  // existe): se escriben las claves que la dueña tocó y las que no tienen fila.
  function inventarioCon(filas: Record<string, number>) {
    const guardadas: { clave: string; stock: number }[][] = [];
    return {
      guardadas,
      async getStock(_n: string, claves: string[]) {
        return Object.fromEntries(claves.filter((c) => c in filas).map((c) => [c, filas[c]]));
      },
      async setStockMany(_n: string, f: { clave: string; stock: number }[]) {
        guardadas.push(f);
      },
    };
  }
  const todasLasFilas = { "ref-z1": 22, "ref-z1::6": 0, "ref-z1::8": 2, "ref-z1::10": 20, correa: 5 };

  it("solo fija la talla que cambió, y el total del producto", async () => {
    const inv = inventarioCon(todasLasFilas);
    const cambiado: Service = { ...jean, stockPorOpcion: { "6": 0, "8": 5, "10": 20 }, stock: 25 };
    await guardarUnidades(inv, "neg", [cambiado, correa], new Set(["ref-z1::8"]));
    expect(inv.guardadas).toEqual([[{ clave: "ref-z1", stock: 25 }, { clave: "ref-z1::8", stock: 5 }]]);
  });

  it("cambiar solo el precio no toca ninguna unidad", async () => {
    const inv = inventarioCon(todasLasFilas);
    await guardarUnidades(inv, "neg", [{ ...jean, price: 80000 }, correa], new Set());
    expect(inv.guardadas).toEqual([]);
  });

  it("escribir el mismo número que ya mostraba igual lo fija (antes no corregía un inventario distinto)", async () => {
    const inv = inventarioCon({ ...todasLasFilas, "ref-z1::10": 10 });
    const enCero: Service = { ...jean, stockPorOpcion: { "6": 0, "8": 0, "10": 0 }, stock: 0 };
    await guardarUnidades(inv, "neg", [enCero], new Set(["ref-z1::10"]));
    expect(inv.guardadas[0]).toContainEqual({ clave: "ref-z1::10", stock: 0 });
  });

  it("un producto nuevo (o sin fila todavía) fija todas sus filas", async () => {
    const inv = inventarioCon({});
    await guardarUnidades(inv, "neg", [correa], new Set());
    expect(inv.guardadas).toEqual([[{ clave: "correa", stock: 5 }]]);
  });

  it("con 'conNumeros' (archivo importado, plantilla) cada número es un dato", async () => {
    const inv = inventarioCon(todasLasFilas);
    await guardarUnidades(inv, "neg", [{ ...correa, stock: 9 }], "conNumeros");
    expect(inv.guardadas).toEqual([[{ clave: "correa", stock: 9 }]]);
  });

  it("si el inventario falla, lanza (quien guarda se lo dice a la dueña)", async () => {
    const roto = { getStock: async () => Promise.reject(new Error("caído")), setStockMany: async () => {} };
    await expect(guardarUnidades(roto, "neg", [correa], new Set())).rejects.toThrow("caído");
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

  it("pide todo el inventario en UNA llamada (T-224: el adaptador manda las claves en el cuerpo, sin límite)", async () => {
    const muchos = { ...config, services: Array.from({ length: 600 }, (_, i) => ({ ...jean, id: `j${i}` })) } as unknown as BusinessConfig;
    const pedidas: number[] = [];
    await conStockReal(muchos, { getStock: async (_n: string, claves: string[]) => (pedidas.push(claves.length), {}) }, "neg");
    // 600 productos × (total + 3 tallas)
    expect(pedidas).toEqual([2400]);
  });

  it("si el inventario falla, la IA ve el catálogo como estaba", async () => {
    const r = await conStockReal(config, { getStock: async () => Promise.reject(new Error("caído")) }, "neg");
    expect(r).toBe(config);
  });
});
