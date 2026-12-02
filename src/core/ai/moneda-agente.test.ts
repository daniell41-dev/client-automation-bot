/**
 * T-164/T-166: el agente en un negocio que acepta varias monedas. Se simula
 * la IA para probar lo que hace el MOTOR: el resumen trae el total en cada
 * moneda (sin preguntar en cuál paga) y, si el cliente la dice, la usa.
 */
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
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
const ia = (r: AgentResponse, vio?: AgentTurnInput[]): ILLMProvider => ({
  async enhance(ctx) {
    return ctx.draftResponse;
  },
  async extractDateTime() {
    return null;
  },
  async interpret() {
    return null;
  },
  async runAgent(input) {
    vio?.push(input);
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

describe("T-166: el total en todas las monedas, sin preguntar en cuál paga", () => {
  it("con todo listo, va el resumen con el total en cada moneda y los botones de confirmar", async () => {
    const r = await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 1 }]), msg("eso es todo"), config, ia({ respuesta: "¡Perfecto!", acciones: [] }), persona, [], now);
    const texto = sinNbsp(r!.messages[0].text);
    expect(texto).not.toContain("¿En qué moneda");
    expect(texto).toContain("Total:\n• Bolívares: Bs. 3.850\n• Dólares: US$ 10\n• USDT: 10 USDT");
    expect(r!.lead.stage).toBe("esperando_confirmacion");
    expect(r!.lead.monedaPago ?? null).toBeNull();
  });

  it("si el cliente dice «pago en dólares», el resumen sale en dólares con los precios de la dueña", async () => {
    const r = await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 2 }]), msg("listo, pago en dólares"), config, ia({ respuesta: "Listo.", acciones: [] }), persona, [], now);
    expect(r!.lead.monedaPago).toBe("USD");
    expect(r!.lead.stage).toBe("esperando_confirmacion");
    const texto = sinNbsp(r!.messages[0].text);
    expect(texto).toContain("Total: US$ 20");
    expect(texto).not.toContain("Bs.");
  });

  it("solo las monedas en que TODOS los productos tienen precio", async () => {
    const r = await runAgentTurn(
      conCarrito([{ serviceId: "netflix", cantidad: 1 }, { serviceId: "disney", cantidad: 1 }]),
      msg("eso es todo"),
      config,
      ia({ respuesta: "Bien.", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(sinNbsp(r!.messages[0].text)).toContain("Total:\n• Bolívares: Bs. 6.850\n• Dólares: US$ 18");
  });

  it("si el carrito cambia y la moneda que dijo ya no sirve, se olvida y el resumen vuelve a todas", async () => {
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
    expect(sinNbsp(r!.messages[0].text)).toContain("Total:\n• Bolívares: Bs. 6.850\n• Dólares: US$ 18");
  });

  it("la IA ve el total en todas las monedas (para contestar «¿cuánto es?» sin inventar)", async () => {
    const vio: AgentTurnInput[] = [];
    await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 1 }], { name: undefined }), msg("¿cuánto es?"), config, ia({ respuesta: "Son Bs. 3.850.", acciones: [] }, vio), persona, [], now);
    expect(sinNbsp(vio[0].lead.totales ?? "")).toBe("Bs. 3.850 · US$ 10 · 10 USDT");
  });

  it("un negocio de una sola moneda: resumen de siempre", async () => {
    const unaMoneda = { ...config, monedasExtra: undefined } as BusinessConfig;
    const r = await runAgentTurn(conCarrito([{ serviceId: "netflix", cantidad: 1 }]), msg("eso es todo"), unaMoneda, ia({ respuesta: "Bien.", acciones: [] }), persona, [], now);
    expect(sinNbsp(r!.messages[0].text)).toContain("Total: Bs. 3.850");
    expect(sinNbsp(r!.messages[0].text)).not.toContain("US$");
  });
});
