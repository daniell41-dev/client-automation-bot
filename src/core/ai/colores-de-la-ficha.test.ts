/**
 * T-231: el asistente no inventa colores. En la demo del mayorista la IA
 * contestó "azul claro, azul medio, azul oscuro, blanco o negro" para unas
 * bermudas sin color en su ficha. El código frena la respuesta, el cliente lee
 * que se consulta y la pregunta le llega a la dueña.
 */

import { describe, expect, it } from "vitest";

import { RESPUESTA_DATO_NO_CARGADO, runAgentTurn } from "@/core/ai/agent";
import { buildAgentSystemPrompt } from "@/core/ai/agent-prompt";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage } from "@/core/types";

const config = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  services: [
    { id: "r0112", name: "Bermuda Baggy Dama Rigido", referencia: "R0112", description: "composicion: 100% Algodón", price: 75000, modo: "pedido", categoria: "Bermuda>Baggy" },
    { id: "r0038", name: "Jeans Skinny Dama", referencia: "R0038", description: "Skinny tono Azul Medio.", price: 75000, modo: "pedido", categoria: "Jeans>Skinny" },
  ],
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
  followUps: [],
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español" } },
} as unknown as BusinessConfig;

const now = new Date("2026-12-10T20:00:00.000Z");
const msg = (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "jeans", from: "573001112233", text, timestamp: now.toISOString() });
const ia = (r: AgentResponse): ILLMProvider => ({
  async enhance(c) {
    return c.draftResponse;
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
const persona = { name: "Ana", tone: "cálida", language: "español" };

describe("T-231: los colores salen de la ficha", () => {
  it("la respuesta real de la demo no llega: el cliente lee que se consulta y la dueña recibe la pregunta", async () => {
    const r = await runAgentTurn(
      null,
      msg("Necesito vermudas talla 12 q mas colores hay"),
      config,
      ia({ respuesta: "En bermudas de dama manejamos varios tonos preciosos:\n• Tono azul claro\n• Tono azul medio\n• Tono azul oscuro\n• Blanco o negro", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(RESPUESTA_DATO_NO_CARGADO);
    expect(r!.consultasTienda).toEqual(["Necesito vermudas talla 12 q mas colores hay"]);
  });

  it("si la IA ya pidió consultar, no se duplica la consulta", async () => {
    const r = await runAgentTurn(
      null,
      msg("que colores tienen las bermudas"),
      config,
      ia({ respuesta: "Las bermudas vienen en azul y negro", acciones: [{ tipo: "consultar_tienda", pregunta: "colores de las bermudas" }] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(RESPUESTA_DATO_NO_CARGADO);
    expect(r!.consultasTienda).toEqual(["colores de las bermudas"]);
  });

  it("el color de su ficha pasa tal cual", async () => {
    const r = await runAgentTurn(null, msg("de que color es la R0038"), config, ia({ respuesta: "La R0038 viene en tono azul medio 💙", acciones: [] }), persona, [], now);
    expect(r!.messages[0].text).toBe("La R0038 viene en tono azul medio 💙");
    expect(r!.consultasTienda).toBeUndefined();
  });

  it("el prompt le dice que los colores y tallas de una categoría salen de sus fichas, no de la información general", async () => {
    let visto = "";
    const espia: ILLMProvider = {
      ...ia({ respuesta: "Hola", acciones: [] }),
      async runAgent(input) {
        visto = buildAgentSystemPrompt(input);
        return { respuesta: "Hola", acciones: [] };
      },
    };
    await runAgentTurn(null, msg("hola"), config, espia, persona, [], now);
    expect(visto).toContain("sus colores, tallas y para quién son salen SOLO de las fichas");
  });
});
