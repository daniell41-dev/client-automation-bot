import { describe, expect, it } from "vitest";
import {
  cambiarStockDeOpcion,
  claveStock,
  conStockPorOpcion,
  filasDeStock,
  lineasDeStock,
  nombresDeFaltantes,
  opcionesAgotadas,
  stockPorOpcionDe,
} from "@/core/catalogo/stock-opcion";
import { servicesSchema } from "@/core/config-schema";
import type { Service } from "@/core/types";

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
    expect(r.stockPorOpcion).toEqual({ "6": 2, "8": 1 });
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

  it("una línea sin talla todavía, o en una talla sin unidades cargadas, solo descuenta el total", () => {
    const sinMapa6: Service = { ...jean, stockPorOpcion: { "8": 1 } };
    expect(lineasDeStock([{ serviceId: "ref-z1", cantidad: 1 }, { serviceId: "ref-z1", cantidad: 1, variante: "6" }], [sinMapa6])).toEqual([
      { serviceId: "ref-z1", cantidad: 2 },
    ]);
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
