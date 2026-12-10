/**
 * T-229: el agente no anota más unidades de las que quedan. En el ensayo de la
 * demo del mayorista pidieron "2 en talla 12" de una referencia con 1 unidad
 * en esa talla: la IA lo anotó y, como la tienda cierra con su propio mensaje
 * (sin pasar por el descuento del inventario), el pedido le habría llegado a
 * la dueña sin poder cumplirse.
 */

import { describe, expect, it } from "vitest";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import {
  respuestaUnidadesNoAlcanzan,
  unidadesQueNoAlcanzan,
} from "@/core/catalogo/stock-opcion";
import type { BusinessConfig, IncomingMessage, Lead, PersonaConfig, Service } from "@/core/types";

const jean: Service = {
  id: "jean-r0001",
  name: "Jean Recto",
  description: "",
  price: 75000,
  modo: "pedido",
  referencia: "R0001",
  variantes: { nombre: "Talla", opciones: ["6", "8", "10", "12", "14"] },
  // Lo que ya trae el catálogo en cada mensaje (las unidades que QUEDAN, T-198).
  stockPorOpcion: { "6": 0, "8": 1, "10": 0, "12": 1, "14": 0 },
  stock: 2,
};
const correa: Service = { id: "correa", name: "Correa", description: "Cuero", price: 15000, modo: "pedido", stock: 3 };
const gorra: Service = { id: "gorra", name: "Gorra", description: "", price: 20000, modo: "pedido" };

const config: BusinessConfig = {
  slug: "jeans",
  name: "Jeans",
  currency: "COP",
  services: [jean, correa, gorra],
  messages: {
    welcome: "Hola",
    askName: "¿A nombre de quién?",
    askDate: "¿Fecha?",
    askConfirm: "¿Confirma?",
    serviceInfo: "{{servicio}} {{precio}}",
    captured: "Listo {{nombre}}",
    fallback: "No le entendí",
  },
  followUps: [],
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español", trato: "tu" } },
  pedidos: { enabled: true, pregunta: "¿Recoger o envío?", opciones: ["Recoger", "Envío"], mensajeCierre: "Bella, regálame tus datos para enviarte {producto}." },
};

const persona: PersonaConfig = { name: "Ana", tone: "cálida", language: "español", trato: "tu" };
const now = new Date("2026-12-10T20:00:00.000Z");
const msg = (text: string): IncomingMessage => ({
  channel: "mock",
  businessSlug: "jeans",
  from: "573000000001",
  text,
  timestamp: now.toISOString(),
});
const ia = (r: AgentResponse): ILLMProvider => ({
  async enhance(ctx) {
    return ctx.draftResponse;
  },
  async extractDateTime() {
    return null;
  },
  async interpret() {
    return null;
  },
  async runAgent() {
    return r;
  },
});
const turno = (texto: string, r: AgentResponse, lead: Lead | null = null) =>
  runAgentTurn(lead, msg(texto), config, ia(r), persona, [], now);

describe("T-229: unidadesQueNoAlcanzan", () => {
  it("con talla, mira las unidades de esa talla", () => {
    expect(unidadesQueNoAlcanzan(jean, 2, "12", 0)).toBe(1);
    expect(unidadesQueNoAlcanzan(jean, 1, "12", 0)).toBeUndefined();
  });

  it("sin talla, mira el total menos lo que ya está en el carrito", () => {
    expect(unidadesQueNoAlcanzan(correa, 4, undefined, 0)).toBe(3);
    expect(unidadesQueNoAlcanzan(correa, 2, undefined, 2)).toBe(1);
    expect(unidadesQueNoAlcanzan(correa, 3, undefined, 0)).toBeUndefined();
    expect(unidadesQueNoAlcanzan(jean, 3, undefined, 0)).toBe(2);
  });

  it("sin unidades cargadas no frena nada: la dueña no controla ese producto", () => {
    expect(unidadesQueNoAlcanzan(gorra, 50, undefined, 0)).toBeUndefined();
  });
});

describe("T-229: respuestaUnidadesNoAlcanzan", () => {
  it("dice cuántas quedan y ofrece esas, en el trato del negocio", () => {
    expect(respuestaUnidadesNoAlcanzan(jean, "12", 1, "Jean Recto Ref R0001", "tu")).toBe(
      "De la talla 12 del Jean Recto Ref R0001 solo nos queda 1 unidad. ¿Te la anoto?",
    );
    expect(respuestaUnidadesNoAlcanzan(correa, undefined, 3, "Correa")).toBe(
      "Del Correa solo nos quedan 3 unidades. ¿Le anoto las 3?",
    );
  });
});

describe("T-229: el agente no anota más de lo que queda", () => {
  it("«dame 2 en talla 12» con 1 unidad: no lo anota, dice cuántas quedan y no manda el cierre", async () => {
    const r = await turno("dame 2 en talla 12 de la R0001", {
      respuesta: "¡Listo! Ya anoté las 2 unidades en talla 12. ¿Me regalas tu nombre?",
      acciones: [
        { tipo: "guardar_cantidad", servicioId: "jean-r0001", cantidad: 2, variante: "12" },
        { tipo: "pedir_datos_cierre" },
      ],
    });
    expect(r!.lead.items ?? []).toEqual([]);
    expect(r!.messages[0].text).toContain("solo nos queda 1 unidad");
    expect(r!.messages[0].text).not.toContain("Ya anoté");
    expect(r!.messages[0].text).not.toContain("regálame tus datos");
  });

  it("con lo que sí hay, anota igual que antes", async () => {
    const r = await turno("dame 1 en talla 12 de la R0001", {
      respuesta: "¡Listo! Te anoté 1 en talla 12.",
      acciones: [{ tipo: "guardar_cantidad", servicioId: "jean-r0001", cantidad: 1, variante: "12" }],
    });
    expect(r!.lead.items).toEqual([expect.objectContaining({ serviceId: "jean-r0001", cantidad: 1, variante: "12" })]);
    expect(r!.messages[0].text).toContain("Te anoté 1");
  });
});

describe("T-229: la IA ve cuántas unidades quedan", () => {
  it("por talla, solo las que tienen, con su número; sin tallas, el total", async () => {
    const { buildAgentSystemPrompt, opcionesConUnidades } = await import("@/core/ai/agent-prompt");
    expect(opcionesConUnidades(jean.variantes!, ["6", "10", "14"], { "8": 1, "12": 1 })).toBe(
      "Talla (con unidades): 8 (quedan 1), 12 (quedan 1).",
    );
    let visto = "";
    const espia: ILLMProvider = {
      ...ia({ respuesta: "Hola", acciones: [] }),
      async runAgent(input) {
        visto = buildAgentSystemPrompt(input);
        return { respuesta: "Hola", acciones: [] };
      },
    };
    await runAgentTurn(null, msg("hola"), config, espia, persona, [], now);
    expect(visto).toContain("Talla (con unidades): 8 (quedan 1), 12 (quedan 1).");
    expect(visto).toContain("Correa");
    expect(visto).toContain("Quedan: 3 und.");
    expect(visto).toContain("es lo máximo que puedes anotar");
  });
});
