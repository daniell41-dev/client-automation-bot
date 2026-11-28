/**
 * T-164: el agente en un negocio que acepta varias monedas. Se simula la IA
 * para probar lo que hace el MOTOR: pregunta la moneda antes del resumen, la
 * lee de lo que dice el cliente y arma el total con los precios de la dueña.
 */
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage, Lead, PersonaConfig } from "@/core/types";

const config = {
  slug: "streaming",
  name: "Streaming VE",
  currency: "VES",
  monedasExtra: ["USD", "USDT"],
  catalogo: { modoPorDefecto: "pedido" },
  services: [
    { id: "netflix", name: "Netflix", description: "Perfil", price: 3850, modo: "pedido", preciosMoneda: { USD: 10, USDT: 10 } },
    { id: "disney", name: "Disney+", description: "Perfil", price: 3000, modo: "pedido", preciosMoneda: { USD: 8 } },
  ],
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
} as unknown as BusinessConfig;

const persona: PersonaConfig = { name: "Ana", tone: "cálida", language: "español de Venezuela" };
const now = new Date("2026-11-28T15:00:00.000Z");
const msg = (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "streaming", from: "584125550101", text, timestamp: now.toISOString() });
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

const conCarrito = (items: Lead["items"], extra: Partial<Lead> = {}): Lead => ({
  id: "l1",
  businessSlug: "streaming",
  channel: "mock",
  contact: "584125550101",
  name: "Carla",
  items,
  state: "interesado",
  stage: "carrito_abierto",
  createdAt: now.toISOString(),
  updatedAt: now.toISOString(),
  lastInboundAt: now.toISOString(),
  followUpsSent: [],
  serviceId: items?.[0]?.serviceId,
  ...extra,
});
const sinNbsp = (t: string) => t.replace(/ /g, " ");

describe("T-164: la moneda de pago en modo agente", () => {
  it("con todo listo menos la moneda, pregunta con el total en cada moneda y botones (no muestra el resumen todavía)", async () => {
    const r = await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 1 }]), msg("eso es todo"), config, ia({ respuesta: "¡Perfecto!", acciones: [] }), persona, [], now);
    const texto = sinNbsp(r!.messages[0].text);
    expect(texto).toContain("¿En qué moneda va a pagar?");
    expect(texto).toContain("Bs. 3.850");
    expect(texto).toContain("US$ 10");
    expect(texto).toContain("10 USDT");
    expect(r!.messages[0].options).toEqual(["Bs", "USD", "USDT"]);
    expect(r!.lead.stage).not.toBe("esperando_confirmacion");
  });

  it("el cliente elige «USD»: queda guardado y el resumen sale en dólares con los precios de la dueña", async () => {
    const r = await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 2 }]), msg("USD"), config, ia({ respuesta: "Listo.", acciones: [] }), persona, [], now);
    expect(r!.lead.monedaPago).toBe("USD");
    expect(r!.lead.stage).toBe("esperando_confirmacion");
    expect(sinNbsp(r!.messages[0].text)).toContain("Total: US$ 20");
  });

  it("solo se ofrecen las monedas en que TODOS los productos tienen precio", async () => {
    const r = await runAgentTurn(
      conCarrito([{ serviceId: "netflix", cantidad: 1 }, { serviceId: "disney", cantidad: 1 }]),
      msg("eso es todo"),
      config,
      ia({ respuesta: "Bien.", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].options).toEqual(["Bs", "USD"]);
  });

  it("si el carrito cambia y la moneda ya no sirve, se vuelve a preguntar", async () => {
    const r = await runAgentTurn(
      conCarrito([{ serviceId: "netflix", cantidad: 1 }, { serviceId: "disney", cantidad: 1 }], { monedaPago: "USDT" }),
      msg("eso es todo"),
      config,
      ia({ respuesta: "Bien.", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.lead.monedaPago).toBeNull();
    expect(r!.messages[0].text).toContain("¿En qué moneda va a pagar?");
  });

  it("un negocio de una sola moneda no pregunta: resumen directo", async () => {
    const unaMoneda = { ...config, monedasExtra: undefined } as BusinessConfig;
    const r = await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 1 }]), msg("eso es todo"), unaMoneda, ia({ respuesta: "Bien.", acciones: [] }), persona, [], now);
    expect(r!.messages[0].text).not.toContain("¿En qué moneda");
    expect(sinNbsp(r!.messages[0].text)).toContain("Total: Bs. 3.850");
  });
});
