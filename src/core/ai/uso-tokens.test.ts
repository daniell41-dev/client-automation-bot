/**
 * T-194: los tokens de cada llamada llegan a `uso_ia`. Antes las columnas
 * existían pero quedaban en 0, y el costo real por negocio solo se podía
 * estimar mirando el saldo de Google.
 */

import { describe, expect, it } from "vitest";

import { OpenAICompatibleProvider } from "@/core/ai/openai-compatible";
import type { ILLMProvider, LLMContext } from "@/core/ai/provider";
import { ResilientProvider } from "@/core/ai/resilient";
import type { AiUsageEntry, AiUsageRepository } from "@/core/storage/usage-repository";

const ctx: LLMContext = {
  businessName: "Negocio",
  persona: { name: "Ana", tone: "cálida", language: "español" },
  history: [],
  draftResponse: "Hola",
  stage: "inicio",
};

function fetchConUso(texto: string, usage?: { prompt_tokens: number; completion_tokens: number }) {
  return (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: texto } }], ...(usage && { usage }) }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
}

const proveedor = (fetchImpl: typeof fetch) =>
  new OpenAICompatibleProvider({ name: "test", baseURL: "https://api.example.com/v1", apiKey: "k", model: "m", fetchImpl });

describe("T-194: tokens por llamada", () => {
  it("el proveedor suma lo que informa la API y vuelve a cero al consultarlo", async () => {
    const p = proveedor(fetchConUso("¡Hola!", { prompt_tokens: 1200, completion_tokens: 300 }));
    await p.enhance(ctx);
    await p.enhance(ctx);
    expect(p.consumirUso()).toEqual({ tokensIn: 2400, tokensOut: 600 });
    expect(p.consumirUso()).toBeUndefined();
  });

  it("sin `usage` en la respuesta no inventa números", async () => {
    const p = proveedor(fetchConUso("¡Hola!"));
    await p.enhance(ctx);
    expect(p.consumirUso()).toBeUndefined();
  });

  it("ResilientProvider registra los tokens de la llamada en uso_ia", async () => {
    const registrados: AiUsageEntry[] = [];
    const repo = {
      async registrar(e: AiUsageEntry) {
        registrados.push(e);
      },
    } as unknown as AiUsageRepository;
    const p = proveedor(fetchConUso("¡Hola!", { prompt_tokens: 900, completion_tokens: 150 }));
    const cadena = new ResilientProvider([p as ILLMProvider], { repo, negocio: "jeans" });
    await cadena.enhance(ctx);
    expect(registrados).toEqual([
      expect.objectContaining({ negocio: "jeans", proveedor: "m", llamadas: 1, tokensIn: 900, tokensOut: 150 }),
    ]);
  });
});
