/**
 * T-196: lo que escribe la IA es lo que le llega al cliente.
 *
 * En la demo con el mayorista, "¿Qué tallas tiene la R0133?" y "Basado en esta
 * referencia R0002 qué tipo de tela tiene" contaban como "¿qué venden?" (una
 * regla de palabras clave: "qué… tiene") y el código cambiaba la respuesta de
 * la IA por el resumen del catálogo. Estas pruebas fijan que ya no pasa, con
 * un catálogo grande (más de 8 productos), que era el caso de la regla.
 */

import { describe, expect, it } from "vitest";

import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage, PersonaConfig, Service } from "@/core/types";

const producto = (ref: string, categoria: string): Service => ({
  id: `ref-${ref.toLowerCase()}`,
  name: `Jean ${categoria} ${ref}`,
  description: "",
  price: 75000,
  categoria: `Jeans>${categoria}`,
  modo: "pedido",
  referencia: ref,
  variantes: { nombre: "Talla", opciones: ["6", "8", "10", "12", "14", "16"] },
});

const config: BusinessConfig = {
  slug: "jeans",
  name: "Jeans",
  currency: "COP",
  services: ["Skinny", "Recto", "Bota", "Mom", "Slim", "Short", "Overol", "Baggy", "Cargo", "Torero"].map((c, i) =>
    producto(`R01${i}`, c),
  ),
  messages: {
    welcome: "Hola",
    askName: "¿A nombre de quién?",
    askDate: "¿Fecha?",
    askConfirm: "¿Confirma?",
    serviceInfo: "{{servicio}} {{precio}}",
    captured: "Listo",
    fallback: "No le entendí",
  },
  followUps: [],
};

const persona: PersonaConfig = { name: "Ana", tone: "cálida", language: "español de Colombia" };
const now = new Date("2026-12-07T20:00:00.000Z");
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

async function texto(mensaje: string, respuesta: string): Promise<string> {
  const r = await runAgentTurn(null, msg(mensaje), config, ia({ respuesta, acciones: [] }), persona, [], now);
  return r!.messages[0].text;
}

describe("T-196: sin reglas de palabras clave sobre la respuesta", () => {
  it("«¿Qué tallas tiene la R010?» recibe lo que dijo la IA, no el resumen del catálogo", async () => {
    const respuesta = "La R010 viene de la talla 6 a la 16.";
    expect(await texto("Que tallas tiene la R010 ?", respuesta)).toBe(respuesta);
  });

  it("«qué tipo de tela tiene» tampoco se toma como «¿qué venden?»", async () => {
    const respuesta = "No tengo cargada la tela de esa referencia; se lo consulto con la tienda.";
    expect(await texto("Basado en esta referencia R011 que tipo de tela tiene este jean", respuesta)).toBe(respuesta);
  });

  it("«¿qué venden?» también es respuesta de la IA", async () => {
    const respuesta = "Manejamos jeans de varios cortes: skinny, recto, bota, mom y más. ¿Cuál le interesa?";
    expect(await texto("que venden", respuesta)).toBe(respuesta);
  });
});

describe("T-199: consultar con la tienda", () => {
  it("la pregunta que la IA no sabe responder sale en el resultado, y su texto llega tal cual", async () => {
    const respuesta = "No tengo ese dato a la mano; ya se lo consulto con la tienda.";
    const r = await runAgentTurn(
      null,
      msg("la tela del jean es rigida o strech?"),
      config,
      ia({ respuesta, acciones: [{ tipo: "consultar_tienda", pregunta: "¿la tela del jean es rígida o strech?" }] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(respuesta);
    expect(r!.consultasTienda).toEqual(["¿la tela del jean es rígida o strech?"]);
  });

  it("sin consulta, el resultado no la trae", async () => {
    const r = await runAgentTurn(null, msg("hola"), config, ia({ respuesta: "¡Hola!", acciones: [] }), persona, [], now);
    expect(r!.consultasTienda).toBeUndefined();
  });
});
