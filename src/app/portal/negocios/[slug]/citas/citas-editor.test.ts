/**
 * T-211: en una tienda (nada para reservar), la página no obliga a bajar por
 * una fila por producto para llegar a la modalidad de pedido y al mensaje de
 * cierre: esos van primero y los productos se resumen en una línea.
 */

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Las acciones del portal hablan con Supabase; aquí solo interesa lo que se dibuja.
vi.mock("@/app/portal/actions", () => ({ guardarConfigParcial: async () => ({}), marcarAtendido: async () => ({}) }));
vi.mock("@/components/phone-preview", () => ({ PhonePreview: () => null }));

import { CitasEditor } from "./citas-editor";
import type { DiaAtencion, PedidosConfig, Service } from "@/core/types";

const horarios: DiaAtencion[] = Array.from({ length: 7 }, (_, dow) => ({ dow, abierto: false, tramos: [] })) as unknown as DiaAtencion[];
const pedidos: PedidosConfig = { enabled: true, pregunta: "¿Envío o recoger?", opciones: ["Envío", "Recoger en la bodega"] };
const jean = (i: number): Service => ({ id: `j${i}`, name: `Jean número ${i}`, description: "", price: 75000, modo: "pedido" });

function dibujar(services: Service[]): string {
  return renderToStaticMarkup(
    createElement(CitasEditor, {
      slug: "jeans",
      initialServices: services,
      initialHorarios: horarios,
      initialPedidos: pedidos,
      proximas: [],
      pasadas: [],
      botName: "Ana",
      botActivo: true,
    }),
  );
}

describe("T-211: Citas y reservas en una tienda", () => {
  it("con solo productos que se piden, la modalidad de pedido va antes y los productos en una línea", () => {
    const html = dibujar([jean(1), jean(2), jean(3)]);
    expect(html.indexOf("Modalidad de pedido")).toBeLessThan(html.indexOf("Servicios reservables"));
    expect(html).toContain("3 productos se piden, no se reservan");
    // El nombre sigue en los datos ocultos del formulario; lo que no debe haber es su fila.
    expect(html).not.toContain(">Jean número 1<");
  });

  it("con servicios que se agendan, el orden es el de siempre y solo se listan esos", () => {
    const corte: Service = { id: "corte", name: "Corte de cabello", description: "", price: 20000, durationMinutes: 30, reservable: true };
    const html = dibujar([corte, jean(1)]);
    expect(html.indexOf("Servicios reservables")).toBeLessThan(html.indexOf("Modalidad de pedido"));
    expect(html).toContain("Corte de cabello");
    expect(html).toContain("1 producto se pide, no se reserva");
    // El nombre sigue en los datos ocultos del formulario; lo que no debe haber es su fila.
    expect(html).not.toContain(">Jean número 1<");
  });
});
