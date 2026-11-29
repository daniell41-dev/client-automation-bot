import { describe, expect, it } from "vitest";
import { RUBROS_BASE, RUBROS_UNIFICADOS } from "@/businesses/rubros";
import { parseBusinessConfig } from "@/core/config-schema";
import { modoDelItem } from "@/core/engine/modo-item";

describe("rubros base (T-40)", () => {
  it("T-145: son cuatro, uno por lenguaje del portal", () => {
    expect(RUBROS_BASE.map((r) => r.slug)).toEqual(["belleza", "restaurante", "tienda", "servicios"]);
  });

  it("T-145: cada rubro viejo pasa a uno que existe", () => {
    const slugs = new Set(RUBROS_BASE.map((r) => r.slug));
    expect(Object.entries(RUBROS_UNIFICADOS)).toEqual([
      ["estetica", "belleza"],
      ["peluqueria", "belleza"],
      ["masajes", "belleza"],
      ["ropa", "tienda"],
    ]);
    for (const destino of Object.values(RUBROS_UNIFICADOS)) expect(slugs.has(destino)).toBe(true);
  });

  it("T-145: Belleza junta los servicios de estética, peluquería y spa", () => {
    const belleza = RUBROS_BASE.find((r) => r.slug === "belleza")!.template;
    const ids = belleza.services.map((s) => s.id);
    for (const id of ["corte-dama", "corte-caballero", "unas", "limpieza-facial", "masaje-relajante"]) expect(ids).toContain(id);
  });

  it.each(RUBROS_BASE)("$nombre pasa el schema (regla 5 de AGENTS.md)", (rubro) => {
    expect(parseBusinessConfig(JSON.parse(JSON.stringify(rubro.template)))).not.toBeNull();
  });

  it("belleza y servicios agendan; el restaurante y la tienda venden", () => {
    for (const rubro of RUBROS_BASE) {
      const modos = new Set(rubro.template.services.map((s) => modoDelItem(s, rubro.template.catalogo)));
      expect([...modos]).toEqual([["restaurante", "tienda"].includes(rubro.slug) ? "pedido" : "cita"]);
    }
  });

  it("el restaurante viene con domicilio/recoger y comprobante activados", () => {
    const restaurante = RUBROS_BASE.find((r) => r.slug === "restaurante")!.template;
    expect(restaurante.pedidos?.enabled).toBe(true);
    expect(restaurante.pagos?.requiereComprobante).toBe(true);
  });

  it("ninguna plantilla nace con el bot encendido", () => {
    expect(RUBROS_BASE.every((r) => r.template.botActivo === false)).toBe(true);
  });

  it("T-110: solo la tienda trae referencia y detalles encendidos", () => {
    for (const rubro of RUBROS_BASE) {
      const campos = rubro.template.catalogo?.campos;
      const esperado = rubro.slug === "tienda";
      expect(campos?.referencia === true).toBe(esperado);
      expect(campos?.detalles === true).toBe(esperado);
    }
  });
});
