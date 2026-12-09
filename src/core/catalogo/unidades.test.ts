/**
 * T-224: las unidades viven SOLO en `inventario`. La config guarda si un
 * producto controla unidades ("total" / "porOpcion"), nunca cuántas.
 *
 * Origen: en producción (dic-2026) el Catálogo de la tienda de jeans decía 0
 * en la talla 10 y el inventario 10. El paso que copiaba de uno a otro pedía
 * todas las claves en una dirección; con cientos de tallas la respuesta se
 * rompía (UND_ERR_HEADERS_OVERFLOW), el error se tragaba y el asistente seguía
 * ofreciendo la talla.
 */
import { describe, expect, it } from "vitest";
import {
  clavesDelCatalogo,
  clavesDeUnidades,
  conUnidades,
  controlDeUnidades,
  guardarUnidades,
  lineasDeStock,
  productoAgotado,
  sinNumeros,
} from "@/core/catalogo/stock-opcion";
import { SupabaseInventoryRepository } from "@/core/storage/adapters/supabase/inventory";
import { makeFakeSupabaseDb } from "@/core/storage/adapters/supabase/fake-supabase";
import type { Service } from "@/core/types";

const base = { description: "", price: 10, modo: "pedido" as const };
const jean: Service = { ...base, id: "jean", name: "Jean", variantes: { nombre: "Talla", opciones: ["6", "8", "10"] } };
const correa: Service = { ...base, id: "correa", name: "Correa" };

describe("controlDeUnidades / clavesDeUnidades", () => {
  it("de la marca guardada (sin números)", () => {
    expect(controlDeUnidades({ ...jean, unidades: "porOpcion" })).toBe("porOpcion");
    expect(controlDeUnidades({ ...correa, unidades: "total" })).toBe("total");
    expect(controlDeUnidades(correa)).toBeNull();
    expect(clavesDeUnidades({ ...jean, unidades: "porOpcion" })).toEqual(["jean", "jean::6", "jean::8", "jean::10"]);
    expect(clavesDeUnidades({ ...correa, unidades: "total" })).toEqual(["correa"]);
  });

  it("de los números en memoria (o de un catálogo de antes de T-224)", () => {
    expect(controlDeUnidades({ ...jean, stockPorOpcion: { "6": 1 }, stock: 1 })).toBe("porOpcion");
    expect(controlDeUnidades({ ...correa, stock: 3 })).toBe("total");
  });

  it("por talla sin un único detalle (talla y color) cuenta como total", () => {
    const dos: Service = { ...base, id: "j2", name: "J2", detalles: [{ nombre: "Talla", opciones: ["8"] }, { nombre: "Color", opciones: ["Azul"] }] };
    expect(controlDeUnidades({ ...dos, unidades: "porOpcion" })).toBe("total");
  });
});

describe("sinNumeros: lo que se guarda en la config", () => {
  it("quita los números y deja la marca", () => {
    expect(sinNumeros({ ...jean, stockPorOpcion: { "6": 0, "8": 2, "10": 1 }, stock: 3 })).toEqual({ ...jean, unidades: "porOpcion" });
    expect(sinNumeros({ ...correa, stock: 0 })).toEqual({ ...correa, unidades: "total" });
  });

  it("si la dueña borra las unidades en el editor, el producto queda sin control", () => {
    // El editor carga el producto con `conUnidades` (que quita la marca) y la dueña vacía el campo.
    const enEditor = conUnidades({ services: [{ ...correa, unidades: "total" }] }, { correa: 3 }).services[0];
    expect(sinNumeros({ ...enEditor, stock: undefined })).toEqual(correa);
  });

  it("un producto con la marca y sin números (un archivo sin columna de unidades) conserva el control", () => {
    expect(sinNumeros({ ...correa, unidades: "total" })).toEqual({ ...correa, unidades: "total" });
  });
});

describe("conUnidades: todo lee las unidades del inventario", () => {
  it("llena los números desde las filas y quita la marca", () => {
    const r = conUnidades({ services: [{ ...jean, unidades: "porOpcion" }, { ...correa, unidades: "total" }] }, { "jean::8": 2, "jean::10": 10, jean: 12, correa: 4 });
    expect(r.services[0]).toEqual({ ...jean, stockPorOpcion: { "6": 0, "8": 2, "10": 10 }, stock: 12 });
    expect(r.services[1]).toEqual({ ...correa, stock: 4 });
  });

  it("una clave sin fila vale 0 (con control, lo que no se sabe que hay no se ofrece)", () => {
    const r = conUnidades({ services: [{ ...correa, unidades: "total" }] }, {});
    expect(r.services[0].stock).toBe(0);
    expect(productoAgotado(r.services[0])).toBe(true);
  });

  it("un catálogo de antes de T-224 usa sus números donde no hay fila; la fila manda donde la hay", () => {
    const r = conUnidades({ services: [{ ...jean, stockPorOpcion: { "6": 5, "8": 5, "10": 5 }, stock: 15 }] }, { "jean::10": 10 });
    expect(r.services[0].stockPorOpcion).toEqual({ "6": 5, "8": 5, "10": 10 });
  });

  it("un producto sin control de unidades no cambia", () => {
    expect(conUnidades({ services: [correa] }, { correa: 3 }).services[0]).toBe(correa);
  });
});

describe("lineasDeStock con la config guardada (sin números)", () => {
  it("la talla se sigue descontando: el control sale de la marca", () => {
    const guardado: Service = { ...jean, unidades: "porOpcion" };
    expect(lineasDeStock([{ serviceId: "jean", cantidad: 2, variante: "10" }], [guardado])).toEqual([
      { serviceId: "jean", cantidad: 2 },
      { serviceId: "jean::10", cantidad: 2 },
    ]);
  });
});

describe("un catálogo grande (cientos de referencias por talla)", () => {
  // 500 referencias × 6 tallas + su total = 3.500 claves. Con el GET de antes,
  // esto rompía la respuesta y el guardado fallaba en silencio.
  const tallas = ["6", "8", "10", "12", "14", "16"];
  const catalogo: Service[] = Array.from({ length: 500 }, (_, i) => ({
    ...base,
    id: `item-${i}`,
    name: `Ref ${i}`,
    variantes: { nombre: "Talla", opciones: tallas },
    stockPorOpcion: Object.fromEntries(tallas.map((t) => [t, 3])),
    stock: 18,
  }));

  it("se guarda con UNA lectura y UNA escritura, y se vuelve a leer igual", async () => {
    const db = makeFakeSupabaseDb();
    const llamadas = { lecturas: 0, escrituras: 0 };
    const leer = db.selectStock.bind(db);
    const escribir = db.setStockLote.bind(db);
    db.selectStock = async (n, claves) => (llamadas.lecturas++, leer(n, claves));
    db.setStockLote = async (n, filas) => (llamadas.escrituras++, escribir(n, filas));
    const inventario = new SupabaseInventoryRepository(db);

    await guardarUnidades(inventario, "neg-1", catalogo, "conNumeros");
    expect(llamadas).toEqual({ lecturas: 1, escrituras: 1 });
    expect(db.inventario).toHaveLength(3500);

    const guardado = catalogo.map(sinNumeros);
    const leido = conUnidades({ services: guardado }, await inventario.getStock("neg-1", clavesDelCatalogo(guardado)));
    expect(leido.services[499].stockPorOpcion).toEqual(Object.fromEntries(tallas.map((t) => [t, 3])));
  });
});
