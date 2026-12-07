/**
 * T-218: un dato que no está en la ficha del producto no le llega al cliente.
 * En el examen, la IA dijo que la R0002 es "100% algodón" (dato de las
 * bermudas): el código lo frena, el cliente lee "lo consulto" y la pregunta le
 * llega a la dueña.
 */

import { describe, expect, it } from "vitest";

import { RESPUESTA_DATO_NO_CARGADO, runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage } from "@/core/types";

const config = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  services: [
    { id: "r0139", name: "Bermuda Azul Hielo", referencia: "R0139", description: "Bermuda baggy, 100% algodón.", price: 75000, modo: "pedido" },
    { id: "r0002", name: "Jean Recto Cargo", referencia: "R0002", description: "Jean recto cargo, tela rígida, tiro alto.", price: 75000, modo: "pedido" },
  ],
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
  followUps: [],
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español" } },
} as unknown as BusinessConfig;

const now = new Date("2026-12-07T20:00:00.000Z");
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

describe("T-218: cada dato sale de la ficha de ESE producto", () => {
  it("«100% algodón» para la R0002 no llega: el cliente lee que se consulta y la dueña recibe la pregunta", async () => {
    const r = await runAgentTurn(
      null,
      msg("que tela tiene la R0002"),
      config,
      ia({ respuesta: "La R0002 está elaborada en tela rígida (100% algodón).", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(RESPUESTA_DATO_NO_CARGADO);
    expect(r!.consultasTienda).toEqual(["que tela tiene la R0002"]);
  });

  it("el dato de su propia ficha pasa tal cual", async () => {
    const r = await runAgentTurn(
      null,
      msg("de que tela es la R0139"),
      config,
      ia({ respuesta: "La R0139 es 100% algodón, tipo baggy.", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe("La R0139 es 100% algodón, tipo baggy.");
    expect(r!.consultasTienda).toBeUndefined();
  });
});
