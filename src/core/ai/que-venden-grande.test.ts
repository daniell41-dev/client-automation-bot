/**
 * T-181: "¿qué venden?" con un catálogo grande. En la prueba con 136 jeans la
 * IA volvió a saludar y mostró 5 skinny al azar; ahora va el resumen por
 * categorías, armado por el código. Datos inventados.
 */
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage, PersonaConfig, Service } from "@/core/types";
import { precioDesde } from "@/core/catalogo/lista";

const jean = (n: number, categoria: string, price = 75000): Service => ({
  id: `j${n}`,
  name: `Jean ${categoria} ${n}`,
  description: "",
  price,
  categoria,
  modo: "pedido",
});
const services: Service[] = [
  ...Array.from({ length: 6 }, (_, i) => jean(i, "Jeans>Skinny")),
  ...Array.from({ length: 3 }, (_, i) => jean(10 + i, "Jeans>Recto")),
  jean(20, "Jeans>Bota Campana", 65000),
  jean(21, "Shorts>Short"),
  jean(22, "Overoles"),
  jean(23, "#N/A"),
  { ...jean(24, "Bermuda>Baggy", 0), disponible: false },
];
const config = {
  slug: "jeans",
  name: "Jeans al mayor",
  currency: "COP",
  catalogo: { modoPorDefecto: "pedido" },
  services,
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "{{servicio}}", captured: "Listo", fallback: "No le entendí" },
  followUps: [],
} as unknown as BusinessConfig;
const persona: PersonaConfig = { name: "Valeria", tone: "cálida", language: "español" };
const now = new Date("2026-12-03T15:00:00.000Z");
const msg = (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "jeans", from: "573001112233", text, timestamp: now.toISOString() });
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

describe("«¿qué venden?» con un catálogo grande (T-181)", () => {
  it("responde con todo lo que maneja, agrupado por categoría, y no con 5 productos al azar", async () => {
    const respuestaIA: AgentResponse = {
      respuesta: "¡Hola! Vendemos jeans hermosos. ¿Le gustaría ver nuestras opciones de jeans skinny?",
      acciones: [{ tipo: "mostrar_productos", servicioIds: ["j0", "j1", "j2", "j3", "j4"] }],
    };
    const r = await runAgentTurn(null, msg("Que venden ?"), config, ia(respuestaIA), persona, [], now);
    const texto = sinNbsp(r!.messages[0].text);
    expect(texto).toContain("Esto es lo que manejamos:");
    expect(texto).toContain("• Jeans: skinny, recto y bota campana");
    expect(texto).toContain("• Shorts: short");
    expect(texto).toContain("• Overoles");
    expect(texto).toContain("Precios desde $ 65.000.");
    expect(texto).toContain("¿Qué estilo le interesa?");
    // Ni la lista al azar, ni la categoría rota, ni lo que no está disponible.
    expect(texto).not.toContain("1. ");
    expect(texto).not.toContain("#N/A");
    expect(texto).not.toContain("Bermuda");
    expect(texto).not.toContain("¡Hola!");
  });

  it("si pregunta por algo concreto, sigue la respuesta normal de la IA", async () => {
    const r = await runAgentTurn(null, msg("tienen jeans rectos?"), config, ia({ respuesta: "Sí, tenemos rectos.", acciones: [] }), persona, [], now);
    expect(r!.messages[0].text).toContain("Sí, tenemos rectos.");
  });
});

describe("precioDesde (T-182)", () => {
  it("ignora un producto de prueba a $1: no representa al catálogo", () => {
    expect(precioDesde([...services, { ...jean(30, "Jeans>Skinny", 1) }])).toBe(65000);
  });
  it("sin precios no hay «desde»", () => {
    expect(precioDesde([{ ...jean(31, "Jeans>Skinny", 0) }])).toBeUndefined();
  });
});
