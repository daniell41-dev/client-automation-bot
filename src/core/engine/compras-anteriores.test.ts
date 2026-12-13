import { describe, expect, it } from "vitest";

import { comprasAnteriores, MAX_COMPRAS } from "@/core/engine/compras-anteriores";
import type { Pedido } from "@/core/storage/pedido-repository";

function pedido(numero: number, cambios: Partial<Pedido> = {}): Pedido {
  return {
    id: `p${numero}`,
    numero,
    negocio: "neg-1",
    leadId: "lead-1",
    contacto: "573001112233",
    items: [{ serviceId: "r0002", nombre: "Jean recto Ref R0002 · Talla 10", cantidad: 2, precioUnitario: 75000, variante: "10" }],
    total: 150000,
    moneda: "COP",
    estado: "entregado",
    creadoEn: `2026-11-${String(10 + numero).padStart(2, "0")}T15:00:00.000Z`,
    actualizadoEn: "2026-11-20T15:00:00.000Z",
    ...cambios,
  };
}

describe("compras anteriores del cliente (T-238)", () => {
  it("lista las más recientes primero, con la fecha en la hora del negocio", () => {
    const compras = comprasAnteriores([pedido(1), pedido(3, { modalidad: "Envío nacional", cliente: " Marta " })], "America/Bogota");
    expect(compras).toEqual([
      { fecha: "13 nov 2026", productos: ["2 × Jean recto Ref R0002 · Talla 10"], masProductos: 0, modalidad: "Envío nacional", cliente: "Marta", sinConfirmar: false },
      { fecha: "11 nov 2026", productos: ["2 × Jean recto Ref R0002 · Talla 10"], masProductos: 0, sinConfirmar: false },
    ]);
  });

  it("un pedido rechazado o vencido no es una compra", () => {
    const compras = comprasAnteriores([pedido(1, { estado: "rechazado" }), pedido(2, { estado: "vencido" }), pedido(3)]);
    expect(compras).toHaveLength(1);
  });

  it("marca el que todavía espera la revisión de la tienda", () => {
    const [compra] = comprasAnteriores([pedido(1, { estado: "por_verificar" })]);
    expect(compra.sinConfirmar).toBe(true);
  });

  it("no pasa de 3 pedidos ni de 5 productos por pedido", () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ serviceId: `s${i}`, nombre: `Producto ${i}`, cantidad: 1, precioUnitario: 1 }));
    const compras = comprasAnteriores([1, 2, 3, 4, 5].map((n) => pedido(n, { items })));
    expect(compras).toHaveLength(MAX_COMPRAS);
    expect(compras[0].productos).toHaveLength(5);
    expect(compras[0].masProductos).toBe(3);
  });

  it("de noche en Colombia la fecha no salta al día siguiente (UTC)", () => {
    const [compra] = comprasAnteriores([pedido(1, { creadoEn: "2026-12-13T03:00:00.000Z" })], "America/Bogota");
    expect(compra.fecha).toBe("12 dic 2026");
  });
});
