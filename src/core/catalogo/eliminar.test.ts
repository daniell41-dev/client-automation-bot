import { describe, expect, it } from "vitest";
import { catalogoVacio, pausarSiCatalogoVacio, puedeActivarse, quitarProductos } from "@/core/catalogo/eliminar";
import { parseBusinessConfig } from "@/core/config-schema";
import { esteticaBella } from "@/businesses/estetica-bella/config";
import type { BusinessConfig, Service } from "@/core/types";

const producto = (id: string): Service => ({ id, name: id, description: "", price: 1000 });

describe("eliminar varios productos (T-146)", () => {
  it("quita los elegidos y cuenta cuántos", () => {
    const { restantes, eliminados } = quitarProductos([producto("a"), producto("b"), producto("c")], ["a", "c"]);
    expect(restantes.map((s) => s.id)).toEqual(["b"]);
    expect(eliminados).toBe(2);
  });

  it("un id que ya no está no cuenta (eliminar dos veces no es error)", () => {
    expect(quitarProductos([producto("a")], ["a", "fantasma"]).eliminados).toBe(1);
  });

  it("con el catálogo vacío, el asistente se pausa y no se puede activar", () => {
    const config = { ...JSON.parse(JSON.stringify(esteticaBella)), services: [], botActivo: true } as BusinessConfig;
    expect(catalogoVacio(config)).toBe(true);
    expect(pausarSiCatalogoVacio(config)).toBe(true);
    expect(config.botActivo).toBe(false);
    expect(puedeActivarse(config)).toBe(false);
  });

  it("con productos no toca el estado del asistente", () => {
    const config = { ...JSON.parse(JSON.stringify(esteticaBella)), botActivo: true } as BusinessConfig;
    expect(pausarSiCatalogoVacio(config)).toBe(false);
    expect(config.botActivo).toBe(true);
    expect(puedeActivarse(config)).toBe(true);
  });

  it("el esquema acepta un catálogo vacío y el motivo del respaldo", () => {
    const config = {
      ...JSON.parse(JSON.stringify(esteticaBella)),
      services: [],
      respaldoCatalogo: { fecha: "2026-11-30T10:00:00.000Z", services: [producto("a")], motivo: "eliminacion" },
    };
    expect(parseBusinessConfig(config)).not.toBeNull();
  });
});
