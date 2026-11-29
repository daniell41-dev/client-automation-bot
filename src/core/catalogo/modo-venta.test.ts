import { describe, expect, it } from "vitest";
import { cambiarModoDeVenta, modoDeVenta } from "@/core/catalogo/modo-venta";
import type { BusinessConfig } from "@/core/types";

const base = {
  catalogo: { etiqueta: "Producto" },
  services: [
    { id: "netflix", name: "Netflix", description: "", price: 3850, modo: "cita" },
    { id: "disney", name: "Disney+", description: "", price: 3000 },
  ],
} as unknown as BusinessConfig;

describe("modoDeVenta (T-167)", () => {
  it("el que eligió el negocio; sin elegir, cita (como siempre)", () => {
    expect(modoDeVenta(base)).toBe("cita");
    expect(modoDeVenta({ ...base, catalogo: { modoPorDefecto: "pedido" } } as BusinessConfig)).toBe("pedido");
  });

  it("sin elegir pero con todos los productos marcados «pedido», se muestra «pedido»", () => {
    const todos = { ...base, services: base.services.map((s) => ({ ...s, modo: "pedido" as const })) } as BusinessConfig;
    expect(modoDeVenta(todos)).toBe("pedido");
  });
});

describe("cambiarModoDeVenta (T-167)", () => {
  it("pone el modo del negocio y se aplica a TODOS los productos (el portal no tiene uno por producto)", () => {
    const r = cambiarModoDeVenta(base, "pedido");
    expect(r.catalogo?.modoPorDefecto).toBe("pedido");
    expect(r.catalogo?.etiqueta).toBe("Producto");
    expect(r.services.every((s) => s.modo === undefined)).toBe(true);
  });

  it("si el modo no cambió, no toca los productos (un taller que agenda el servicio y vende el repuesto)", () => {
    const mixto = { ...base, catalogo: { modoPorDefecto: "cita" } } as unknown as BusinessConfig;
    expect(cambiarModoDeVenta(mixto, "cita")).toBe(mixto);
  });
});
