/**
 * T-174: "¿qué venden?" con un catálogo chico se contesta con TODOS los
 * productos y sus precios. En una demo la IA nombró solo Netflix y hubo que
 * preguntarle "¿no tienen más cosas?" para que dijera Disney.
 */
import { describe, expect, it } from "vitest";
import { preguntaQueVenden } from "@/core/ai/agent";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage, PersonaConfig } from "@/core/types";

const config = {
  slug: "streaming",
  name: "Streaming VE",
  currency: "VES",
  monedasExtra: ["USD"],
  catalogo: { modoPorDefecto: "pedido" },
  services: [
    { id: "netflix", name: "Netflix", description: "1 pantalla", price: 3850, preciosMoneda: { USD: 10 } },
    { id: "disney", name: "Disney+", description: "1 pantalla", price: 3000, preciosMoneda: { USD: 8 } },
  ],
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "{{servicio}}", captured: "Listo", fallback: "No le entendí" },
  followUps: [],
} as unknown as BusinessConfig;
const persona: PersonaConfig = { name: "Valeria", tone: "cálida", language: "español" };
const now = new Date("2026-12-02T15:00:00.000Z");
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
const sinNbsp = (t: string) => t.replace(/ /g, " ");

describe("preguntaQueVenden (T-174)", () => {
  it.each(["Hola que vendes ?", "¿Qué venden?", "que productos tienen", "No tienes más cosas?", "qué más tienen", "me pasas el catálogo", "¿qué ofrecen?"])(
    "«%s» es una pregunta por el catálogo",
    (t) => expect(preguntaQueVenden(t)).toBe(true),
  );
  it.each(["quiero una pantalla de netflix", "Carla", "¿cuánto cuesta netflix?", "sí"])("«%s» no lo es", (t) =>
    expect(preguntaQueVenden(t)).toBe(false),
  );
});

describe("«¿qué venden?» con pocos productos (T-174)", () => {
  it("si la IA nombra solo uno, va la lista completa con los precios de cada moneda", async () => {
    const r = await runAgentTurn(null, msg("Hola que vendes ?"), config, ia({ respuesta: "¡Hola! Vendemos 1 pantalla de Netflix a Bs. 3.850. ¿Le sumamos una?", acciones: [] }), persona, [], now);
    const texto = sinNbsp(r!.messages[0].text);
    expect(texto).toContain("1. Netflix · Bs. 3.850 · US$ 10");
    expect(texto).toContain("2. Disney+ · Bs. 3.000 · US$ 8");
  });

  it("si la IA ya los nombró a todos, no se repite la lista", async () => {
    const respuesta = "Tenemos Netflix a Bs. 3.850 y Disney+ a Bs. 3.000. ¿Cuál le sumamos?";
    const r = await runAgentTurn(null, msg("¿qué venden?"), config, ia({ respuesta, acciones: [] }), persona, [], now);
    expect(r!.messages[0].text).toBe(respuesta);
  });

  it("con otra pregunta no se agrega nada", async () => {
    const respuesta = "Netflix cuesta Bs. 3.850.";
    const r = await runAgentTurn(null, msg("¿cuánto cuesta netflix?"), config, ia({ respuesta, acciones: [] }), persona, [], now);
    expect(r!.messages[0].text).toBe(respuesta);
  });
});
