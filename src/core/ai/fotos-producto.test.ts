/**
 * T-203 (parte 3): el asistente manda la foto del producto del que habla.
 * La IA solo decide ("mostrar_foto"); el link y el pie (nombre y precio) los
 * pone el código, con los datos del catálogo.
 */

import { describe, expect, it } from "vitest";

import { MAX_FOTOS, runAgentTurn } from "@/core/ai/agent";
import { buildAgentSystemPrompt } from "@/core/ai/agent-prompt";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage, Service } from "@/core/types";

const bermuda = (ref: string, foto?: string): Service => ({
  id: `b-${ref}`,
  name: `Bermuda Baggy Ref ${ref}`,
  description: "",
  price: 75000,
  modo: "pedido",
  referencia: ref,
  ...(foto && { foto }),
});
const config = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  services: [
    bermuda("R0139", "https://x.supabase.co/storage/v1/object/public/productos/n/foto-1.jpg"),
    bermuda("R0133"),
    bermuda("R0134", "https://x.supabase.co/storage/v1/object/public/productos/n/foto-2.jpg"),
    bermuda("R0140", "https://x.supabase.co/storage/v1/object/public/productos/n/foto-3.jpg"),
    bermuda("R0141", "https://x.supabase.co/storage/v1/object/public/productos/n/foto-4.jpg"),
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

describe("T-203: el asistente manda la foto", () => {
  it("debajo de su respuesta, con nombre y precio del catálogo en el pie", async () => {
    const r = await runAgentTurn(
      null,
      msg("como es la R0139?"),
      config,
      ia({ respuesta: "Es una bermuda baggy en azul hielo, mírela:", acciones: [{ tipo: "mostrar_foto", servicioIds: ["b-R0139"] }] }),
      persona,
      [],
      now,
    );
    expect(r!.messages).toHaveLength(2);
    expect(r!.messages[1]).toMatchObject({
      imagenUrl: config.services[0].foto,
      servicioFoto: "b-R0139",
    });
    expect(r!.messages[1].text).toMatch(/^Bermuda Baggy Ref R0139 — \$\s?75\.000$/);
  });

  it("solo productos con foto, sin repetir y máximo 3", async () => {
    const r = await runAgentTurn(
      null,
      msg("muéstrame las bermudas"),
      config,
      ia({
        respuesta: "Estas son:",
        acciones: [{ tipo: "mostrar_foto", servicioIds: ["b-R0133", "b-R0139", "b-R0139", "b-R0134", "b-R0140", "b-R0141", "no-existe"] }],
      }),
      persona,
      [],
      now,
    );
    const fotos = r!.messages.filter((m) => m.imagenUrl);
    expect(fotos.map((m) => m.servicioFoto)).toEqual(["b-R0139", "b-R0134", "b-R0140"]);
    expect(fotos).toHaveLength(MAX_FOTOS);
  });

  it("si el código tuvo que reemplazar el texto de la IA, no manda fotos", async () => {
    // Un número de cuenta inventado: el filtro descarta la respuesta.
    const r = await runAgentTurn(
      null,
      msg("como es la R0139?"),
      config,
      ia({ respuesta: "Mírela, y pague al 3123456789.", acciones: [{ tipo: "mostrar_foto", servicioIds: ["b-R0139"] }] }),
      persona,
      [],
      now,
    );
    expect(r!.messages.filter((m) => m.imagenUrl)).toEqual([]);
  });
});

describe("T-203: lo que ve la IA", () => {
  const input = (services: AgentTurnInput["services"]) =>
    ({
      businessName: "Jeans",
      currency: "COP",
      persona,
      services,
      lead: {},
      history: [],
      message: "hola",
      nowISO: now.toISOString(),
      timezone: "America/Bogota",
    }) as unknown as AgentTurnInput;

  it("marca [CON FOTO] y ofrece la acción solo si algún producto tiene foto (nunca el link)", () => {
    const con = buildAgentSystemPrompt(input([{ id: "b", name: "Bermuda", description: "", price: 1, conFoto: true }]));
    expect(con).toContain("[CON FOTO]");
    expect(con).toContain('"tipo": "mostrar_foto"');
    expect(con).not.toContain("supabase.co");
    const sin = buildAgentSystemPrompt(input([{ id: "b", name: "Bermuda", description: "", price: 1 }]));
    expect(sin).not.toContain("mostrar_foto");
  });
});
