import { describe, expect, it } from "vitest";
import {
  escalonAplicado,
  precioUnitario,
  preciosMayorDe,
  preguntaPorMayor,
  respuestaPreciosMayor,
  unidadesPedido,
  vendeAlMayor,
} from "@/core/engine/precios-mayor";
import { resumenCarrito, totalPedido } from "@/core/engine/flows/pedido";
import { revisarRespuestaIA } from "@/core/ai/filtro-respuesta";
import { buildAgentSystemPrompt, buildAgentUserMessage } from "@/core/ai/agent-prompt";
import { businessConfigSchema } from "@/core/config-schema";
import { handleIncoming } from "@/core/handle";
import { RUBROS_BASE } from "@/businesses/rubros";
import type { BusinessConfig, CartItem, IncomingMessage, Lead, Service } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import type { AgentTurnInput } from "@/core/ai/provider";

/** El caso real: detal $35.000, de 6 a 11 $30.000, de 12 en adelante $27.000. */
const jean: Service = {
  id: "jean-102",
  name: "Jean clásico",
  description: "Denim",
  price: 35000,
  referencia: "102",
  preciosMayor: [30000, 27000],
};
const jean105: Service = {
  id: "jean-105",
  name: "Jean bota",
  description: "Denim",
  price: 40000,
  referencia: "105",
  preciosMayor: [34000, 31000],
};
/** Sin precio al mayor: siempre al detal. */
const correa: Service = { id: "correa", name: "Correa", description: "Cuero", price: 15000 };

const ropa = RUBROS_BASE.find((r) => r.slug === "tienda")!.template;
const config: BusinessConfig = {
  ...ropa,
  catalogo: { ...ropa.catalogo, escalonesMayor: [6, 12] },
  services: [jean, jean105, correa],
};

const formato = (n: number) => `$${n.toLocaleString("es-CO")}`;

describe("precios por cantidad (T-142)", () => {
  it("cada escalón tiene su precio; por debajo del primero, el detal", () => {
    expect(precioUnitario(jean, config, 1)).toBe(35000);
    expect(precioUnitario(jean, config, 5)).toBe(35000);
    expect(precioUnitario(jean, config, 6)).toBe(30000);
    expect(precioUnitario(jean, config, 11)).toBe(30000);
    expect(precioUnitario(jean, config, 12)).toBe(27000);
    expect(precioUnitario(jean, config, 40)).toBe(27000);
  });

  it("un producto sin precio al mayor se cobra al detal aunque el pedido sea grande", () => {
    expect(precioUnitario(correa, config, 20)).toBe(15000);
  });

  it("si falta el precio de un escalón alto, sigue el del anterior (nunca vuelve al detal)", () => {
    const soloSeis: Service = { ...jean, preciosMayor: [30000] };
    expect(precioUnitario(soloSeis, config, 15)).toBe(30000);
  });

  it("T-143: un escalón sin precio (null) se salta sin correr los demás", () => {
    const soloDoce: Service = { ...jean, preciosMayor: [null, 27000] };
    expect(precioUnitario(soloDoce, config, 8)).toBe(35000);
    expect(precioUnitario(soloDoce, config, 12)).toBe(27000);
    expect(businessConfigSchema.safeParse({ ...config, services: [soloDoce] }).success).toBe(true);
  });

  it("sin escalones en el negocio, los precios al mayor del producto no cuentan", () => {
    const sinEscalones = { ...config, catalogo: { ...config.catalogo, escalonesMayor: undefined } };
    expect(precioUnitario(jean, sinEscalones, 20)).toBe(35000);
    expect(vendeAlMayor(sinEscalones)).toBe(false);
  });

  it("se cuentan las unidades de TODO el pedido, de cualquier referencia", () => {
    // 4 de la 102 + 4 de la 105 = 8 unidades → precio de 6 en las dos.
    const items: CartItem[] = [
      { serviceId: "jean-102", cantidad: 4 },
      { serviceId: "jean-105", cantidad: 4 },
    ];
    expect(unidadesPedido(items)).toBe(8);
    expect(totalPedido(items, config.services, config, undefined)).toBe(4 * 30000 + 4 * 34000);
  });

  it("las tallas y colores son líneas distintas pero suman unidades", () => {
    const items: CartItem[] = [
      { serviceId: "jean-102", cantidad: 6, variante: "Talla 30, Color Azul" },
      { serviceId: "jean-102", cantidad: 6, variante: "Talla 32, Color Azul" },
    ];
    expect(totalPedido(items, config.services, config, undefined)).toBe(12 * 27000);
  });

  it("el resumen cobra al mayor y dice por qué bajó el precio", () => {
    const items: CartItem[] = [
      { serviceId: "jean-102", cantidad: 4 },
      { serviceId: "jean-105", cantidad: 4 },
    ];
    const resumen = resumenCarrito(items, config.services, config);
    expect(resumen).toContain("Precio al mayor (8 unidades, desde 6)");
    expect(resumen).toMatch(/Total: .*256\.000/);
  });

  it("al detal el resumen no cambia (sin aviso de mayor)", () => {
    const resumen = resumenCarrito([{ serviceId: "jean-102", cantidad: 2 }], config.services, config);
    expect(resumen).not.toContain("mayor");
    expect(resumen).toMatch(/Total: .*70\.000/);
  });

  it("escalonAplicado dice qué escalón alcanzó el pedido", () => {
    expect(escalonAplicado(config, 5)).toBeUndefined();
    expect(escalonAplicado(config, 6)).toBe(6);
    expect(escalonAplicado(config, 13)).toBe(12);
  });

  it("reconoce cuándo el cliente pregunta por el precio al mayor", () => {
    for (const t of ["¿Cuánto al por mayor?", "precio al mayor", "y por mayor?", "Soy mayorista", "precios mayoristas"]) {
      expect(preguntaPorMayor(t), t).toBe(true);
    }
    for (const t of ["quiero el jean", "la talla mayor", "cuánto vale"]) {
      expect(preguntaPorMayor(t), t).toBe(false);
    }
  });

  it("la respuesta al mayor lista cada producto con sus tres precios y la regla de conteo", () => {
    const r = respuestaPreciosMayor(config, formato);
    expect(r).toContain("102 · Jean clásico: al detal $35.000 · desde 6 und. $30.000 · desde 12 und. $27.000");
    expect(r).toContain("105 · Jean bota");
    expect(r).not.toContain("Correa");
    expect(r).toContain("todas las unidades del pedido");
  });

  it("el filtro de la IA acepta los precios al mayor (y sus múltiplos)", () => {
    const inventado = (texto: string) => {
      const r = revisarRespuestaIA(texto, config);
      return !r.ok && r.motivos.includes("precio_inventado");
    };
    expect(inventado("Desde 6 unidades le queda en $30.000 cada uno.")).toBe(false);
    expect(inventado("Serían $324.000 por las 12.")).toBe(false);
    expect(inventado("Se lo dejo en $28.000.")).toBe(true);
  });

  it("el prompt marca el mayor como reservado a quien lo pregunta y el total del carrito va al mayor", () => {
    const input = {
      businessName: "Jeans",
      currency: "COP",
      locale: "es-CO",
      persona: { name: "Ana", language: "español", tone: "cálido" },
      services: [
        {
          id: "jean-102",
          name: "Jean clásico",
          description: "Denim",
          price: 35000,
          modo: "pedido",
          preciosMayor: preciosMayorDe(jean, config),
        },
      ],
      lead: { stage: "nuevo", items: [{ servicioId: "jean-102", nombre: "Jean clásico", cantidad: 6 }] },
      history: [],
      message: "hola",
      nowISO: new Date().toISOString(),
      timezone: "America/Bogota",
    } as unknown as AgentTurnInput;
    const prompt = `${buildAgentSystemPrompt(input)}\n${buildAgentUserMessage(input)}`;
    // T-200: el precio va en la línea; "solo si lo pregunta" va una vez en la leyenda.
    // T-217: como rangos cerrados, para que la IA no mezcle escalones.
    expect(prompt).toMatch(/Al mayor: de 6 a 11 und\. .*30\.000 c\/u; 12 und\. o más .*27\.000 c\/u\./);
    expect(prompt).toContain("Al mayor = precio solo si el cliente pregunta por precio al mayor o por cantidad");
    expect(prompt).toMatch(/Total: .*180\.000/);
  });

  it("el esquema acepta los escalones y rechaza los desordenados, repetidos o desde 1", () => {
    expect(businessConfigSchema.safeParse(config).success).toBe(true);
    const valido = (escalonesMayor: number[]) =>
      businessConfigSchema.safeParse({ ...config, catalogo: { ...config.catalogo, escalonesMayor } }).success;
    expect(valido([12, 6])).toBe(false);
    expect(valido([6, 6])).toBe(false);
    expect(valido([1, 6])).toBe(false);
  });
});

class Repo implements LeadRepository {
  leads: Lead[] = [];
  async findByContact(b: string, c: string) {
    return this.leads.find((l) => l.businessSlug === b && l.contact === c) ?? null;
  }
  async getById(id: string) {
    return this.leads.find((l) => l.id === id) ?? null;
  }
  async save(l: Lead) {
    const i = this.leads.findIndex((x) => x.id === l.id);
    if (i >= 0) this.leads[i] = l;
    else this.leads.push(l);
    return l;
  }
  async list() {
    return this.leads;
  }
}

const mensaje = (text: string): IncomingMessage => ({
  channel: "mock",
  businessSlug: config.slug,
  from: "573001112233",
  text,
  timestamp: new Date().toISOString(),
});

describe("modo guiado: «¿y al por mayor?» (T-142)", () => {
  const guiado: BusinessConfig = { ...config, ai: { enabled: false } };

  it("contesta con los precios al mayor", async () => {
    const { messages } = await handleIncoming(mensaje("¿Cuánto es al por mayor?"), guiado, new Repo());
    expect(messages[0].text).toContain("precios al mayor");
    expect(messages[0].text).toContain("desde 12 und.");
  });

  it("un negocio sin precios al mayor sigue el camino de siempre", async () => {
    const sinMayor: BusinessConfig = { ...guiado, services: [correa] };
    const { messages } = await handleIncoming(mensaje("¿Cuánto es al por mayor?"), sinMayor, new Repo());
    expect(messages.map((m) => m.text).join(" ")).not.toContain("precios al mayor");
  });
});
