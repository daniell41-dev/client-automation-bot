/**
 * T-203 (parte 4): "talla 12 de esta" respondiendo a una foto. WhatsApp solo
 * da el id del mensaje citado: el producto se busca en el historial, donde se
 * anotó al mandar la foto.
 */

import { describe, expect, it } from "vitest";

import { runAgentTurn } from "@/core/ai/agent";
import { buildAgentUserMessage } from "@/core/ai/agent-prompt";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import { parseInbound } from "@/core/channels/whatsapp/parse";
import { WhatsAppChannel } from "@/core/channels/whatsapp/send";
import { anotarFotos, productoCitado } from "@/core/engine/fotos-enviadas";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import type { BusinessConfig, ConversationTurn, IncomingMessage, Service } from "@/core/types";

const turnoFoto: ConversationTurn = {
  role: "assistant",
  text: "[foto] Bermuda Baggy Ref R0139 — $ 75.000",
  timestamp: "2026-12-07T20:00:00.000Z",
  fotoId: "wamid.FOTO1",
  servicioFoto: "b-R0139",
};

describe("T-203: de la foto citada al producto", () => {
  it("WhatsApp: el mensaje que cita otro trae su id en `respondeA`", () => {
    const [m] = parseInbound({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [{ from: "573001112233", id: "wamid.IN", timestamp: "1765137600", type: "text", text: { body: "talla 12 de esta" }, context: { from: "111", id: "wamid.FOTO1" } }],
              },
            },
          ],
        },
      ],
    });
    expect(m.respondeA).toBe("wamid.FOTO1");
  });

  it("el envío devuelve el id que da Meta", async () => {
    const fetchImpl = async () => ({ ok: true, json: async () => ({ messages: [{ id: "wamid.SALIDA" }] }) }) as unknown as Response;
    const id = await new WhatsAppChannel({ phoneNumberId: "111", accessToken: "T", fetchImpl }).send({ to: "573001112233", text: "hola" });
    expect(id).toBe("wamid.SALIDA");
  });

  it("la foto queda anotada en la conversación y se encuentra por su id", async () => {
    const repo = new SessionMemoryRepository();
    const cliente = { businessSlug: "jeans", from: "573001112233", channel: "whatsapp" as const };
    await anotarFotos(repo, cliente, [turnoFoto]);
    const sesion = await repo.getOrCreate("jeans", "573001112233", "whatsapp");
    expect(productoCitado(sesion.history, "wamid.FOTO1")).toBe("b-R0139");
    expect(productoCitado(sesion.history, "wamid.OTRO")).toBeUndefined();
    expect(productoCitado(sesion.history, undefined)).toBeUndefined();
  });

  it("la IA recibe el producto de la foto citada, aunque el catálogo sea grande", async () => {
    // 60 productos: con catálogo grande la IA ve solo lo que encuentra el buscador.
    const relleno: Service[] = Array.from({ length: 60 }, (_, i) => ({ id: `j${i}`, name: `Jean ${i}`, description: "", price: 70000, modo: "pedido" }));
    const config = {
      slug: "jeans",
      name: "Jeans",
      currency: "COP",
      services: [...relleno, { id: "b-R0139", name: "Bermuda Baggy Ref R0139", description: "", price: 75000, modo: "pedido", referencia: "R0139" }],
      messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
      followUps: [],
    } as unknown as BusinessConfig;
    let visto: AgentTurnInput | undefined;
    const ia: ILLMProvider = {
      async enhance(c) {
        return c.draftResponse;
      },
      async extractDateTime() {
        return null;
      },
      async interpret() {
        return null;
      },
      async runAgent(input) {
        visto = input;
        return { respuesta: "¡Listo!", acciones: [] };
      },
    };
    const msg: IncomingMessage = { channel: "whatsapp", businessSlug: "jeans", from: "573001112233", text: "dame 2 en talla 12 de esta", timestamp: "t", respondeA: "wamid.FOTO1" };
    await runAgentTurn(null, msg, config, ia, { name: "Ana", tone: "x", language: "es" }, [turnoFoto], new Date());
    expect(visto!.fotoCitada).toEqual({ id: "b-R0139", nombre: "Bermuda Baggy Ref R0139" });
    expect(visto!.services.map((s) => s.id)).toContain("b-R0139");
    expect(buildAgentUserMessage(visto!)).toContain("El cliente responde citando la foto de: Bermuda Baggy Ref R0139");
  });

  it("si la respuesta ya dejó el turno de la foto, solo le pone el id (no la duplica)", async () => {
    const repo = new SessionMemoryRepository();
    const cliente = { businessSlug: "jeans", from: "573009990000", channel: "whatsapp" as const };
    const sesion = await repo.getOrCreate("jeans", "573009990000", "whatsapp");
    sesion.history.push({ role: "assistant", text: "[foto] Bermuda Baggy Ref R0139 — $ 75.000", timestamp: "t", servicioFoto: "b-R0139" });
    await repo.save(sesion);
    await anotarFotos(repo, cliente, [turnoFoto]);
    const despues = await repo.getOrCreate("jeans", "573009990000", "whatsapp");
    expect(despues.history).toHaveLength(1);
    expect(despues.history[0].fotoId).toBe("wamid.FOTO1");
  });
});
