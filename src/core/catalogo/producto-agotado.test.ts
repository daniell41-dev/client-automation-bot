/**
 * T-222: un producto sin tallas que se acabó (un plato del restaurante) no se
 * ofrece ni se anota, con o sin IA. Antes solo lo frenaba el inventario al
 * confirmar: en la revisión de los rubros la IA respondió "¡Sí, claro!
 * Contamos con jugo de mora" con 0 unidades.
 */
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import { buildAgentSystemPrompt } from "@/core/ai/agent-prompt";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import { conStockReal, productoAgotado, respuestaProductoAgotado } from "@/core/catalogo/stock-opcion";
import { respond } from "@/core/engine/responder";
import type { BusinessConfig, IncomingMessage, Lead, PersonaConfig, Service } from "@/core/types";

const bandeja: Service = { id: "bandeja", name: "Bandeja paisa", description: "Plato fuerte", price: 28000, modo: "pedido", stock: 10 };
const mora: Service = { id: "mora", name: "Jugo de mora", description: "16 oz", price: 7000, modo: "pedido", stock: 0 };
const limonada: Service = { id: "limonada", name: "Limonada de coco", description: "16 oz", price: 8000, modo: "pedido" };

const config: BusinessConfig = {
  slug: "resto",
  name: "Restaurante de prueba",
  currency: "COP",
  locale: "es-CO",
  services: [bandeja, mora, limonada],
  messages: {
    welcome: "¡Hola! ¿Qué le gustaría pedir?",
    askName: "¿A nombre de quién va el pedido?",
    askDate: "¿Para qué hora?",
    askConfirm: "¿Le confirmo?",
    serviceInfo: "{{servicio}}: {{precio}}",
    captured: "Listo",
    fallback: "No le entendí",
  },
  followUps: [],
};

const now = new Date("2026-12-09T18:00:00.000Z");
const msg = (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "resto", from: "573000000001", text, timestamp: now.toISOString() });

describe("productoAgotado", () => {
  it("sin unidades, o con todas las tallas en 0; sin unidades cargadas nunca", () => {
    expect(productoAgotado(mora)).toBe(true);
    expect(productoAgotado(bandeja)).toBe(false);
    expect(productoAgotado(limonada)).toBe(false);
    const jean: Service = { ...bandeja, id: "jean", variantes: { nombre: "Talla", opciones: ["8", "10"] }, stockPorOpcion: { "8": 0, "10": 0 }, stock: 0 };
    expect(productoAgotado(jean)).toBe(true);
    expect(productoAgotado({ ...jean, stockPorOpcion: { "8": 0, "10": 1 }, stock: 1 })).toBe(false);
  });

  it("el aviso respeta el trato", () => {
    expect(respuestaProductoAgotado("Jugo de mora")).toBe("Uy, Jugo de mora se nos agotó por ahora 🙏 ¿Le ofrezco otra cosa?");
    expect(respuestaProductoAgotado("Jugo de mora", "tu")).toContain("¿Te ofrezco otra cosa?");
  });
});

describe("conStockReal con productos sin tallas", () => {
  it("usa lo que queda después de las ventas: la bandeja se acabó aunque el Catálogo diga 10", async () => {
    const r = await conStockReal(config, { getStock: async () => ({ bandeja: 0 }) }, "neg");
    expect(r.services.find((s) => s.id === "bandeja")?.stock).toBe(0);
    expect(productoAgotado(r.services.find((s) => s.id === "bandeja")!)).toBe(true);
    // Un producto sin unidades cargadas no se consulta ni cambia.
    expect(r.services.find((s) => s.id === "limonada")?.stock).toBeUndefined();
  });

  it("sin fila en el inventario queda lo que escribió la dueña", async () => {
    const r = await conStockReal(config, { getStock: async () => ({}) }, "neg");
    expect(r.services.find((s) => s.id === "bandeja")?.stock).toBe(10);
  });
});

describe("T-222 sin IA", () => {
  it("el menú no muestra lo agotado", () => {
    const r = respond(null, msg("Hola"), config, now);
    expect(r.messages[0].options).toEqual(["Bandeja paisa", "Limonada de coco"]);
  });

  it("si lo pide, se le dice que se agotó y no se le pide nombre ni cantidad", () => {
    const hola = respond(null, msg("Hola"), config, now);
    const r = respond(hola.lead, msg("Jugo de mora"), config, now);
    expect(r.messages[0].text).toBe("Uy, Jugo de mora se nos agotó por ahora 🙏 ¿Le ofrezco otra cosa?");
    expect(r.lead.stage).toBe("menu_enviado");
    expect(r.lead.serviceId).toBeUndefined();
  });

  it("con algo en el carrito, sigue en el carrito", () => {
    let lead: Lead | null = null;
    for (const t of ["Hola", "Bandeja paisa", "Ana", "1"]) lead = respond(lead, msg(t), config, now).lead;
    const r = respond(lead, msg("Jugo de mora"), config, now);
    expect(r.messages[0].text).toContain("se nos agotó");
    expect(r.lead.stage).toBe("carrito_abierto");
    expect(r.lead.items).toEqual([{ serviceId: "bandeja", cantidad: 1 }]);
  });
});

describe("T-222 con IA", () => {
  const persona: PersonaConfig = { name: "Carlos", tone: "amable", language: "español" };
  function llm(r: AgentResponse, vistos: AgentTurnInput[] = []): ILLMProvider {
    return {
      async enhance(ctx) { return ctx.draftResponse; },
      async extractDateTime() { return null; },
      async interpret() { return null; },
      async runAgent(input) { vistos.push(input); return r; },
    };
  }

  it("la IA lo ve marcado [AGOTADO], con su explicación", async () => {
    const vistos: AgentTurnInput[] = [];
    await runAgentTurn(null, msg("tienen jugo de mora?"), config, llm({ respuesta: "Se nos agotó.", acciones: [] }, vistos), persona, [], now);
    expect(vistos[0].services.find((s) => s.id === "mora")?.agotado).toBe(true);
    const prompt = buildAgentSystemPrompt(vistos[0]);
    expect(prompt).toContain('id="mora" | Jugo de mora');
    expect(prompt).toContain("[AGOTADO]");
    expect(prompt).toContain("[AGOTADO] = se acabó por ahora");
  });

  it("si la IA lo anota igual, no entra al carrito y el cliente lee que se agotó", async () => {
    const r = await runAgentTurn(
      null,
      msg("dame un jugo de mora"),
      config,
      llm({ respuesta: "¡Listo! Le anoté un jugo de mora 😊", acciones: [{ tipo: "guardar_cantidad", servicioId: "mora", cantidad: 1 }] }),
      persona,
      [],
      now,
    );
    expect(r!.lead.items ?? []).toEqual([]);
    expect(r!.messages[0].text).toBe("Uy, Jugo de mora se nos agotó por ahora 🙏 ¿Le ofrezco otra cosa?");
  });

  it("no sale en la lista de productos aunque la IA lo incluya", async () => {
    const r = await runAgentTurn(
      null,
      msg("qué bebidas tienen?"),
      config,
      llm({ respuesta: "Estas son las bebidas:", acciones: [{ tipo: "mostrar_productos", servicioIds: ["mora", "limonada", "bandeja"] }] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).not.toContain("Jugo de mora");
    expect(r!.messages[0].text).toContain("Limonada de coco");
  });
});
