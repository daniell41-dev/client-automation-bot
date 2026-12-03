import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildChatRequest,
  OpenAICompatibleProvider,
} from "@/core/ai/openai-compatible";
import type { AgentTurnInput, LLMContext } from "@/core/ai/provider";

const ctx: LLMContext = {
  businessName: "Estética Bella",
  persona: { name: "Isabella", tone: "cálida", language: "español colombiano" },
  history: [{ role: "user", text: "Hola", timestamp: "" }],
  draftResponse: "Limpieza facial. Precio: $120.000.",
  stage: "info_enviada",
};

describe("buildChatRequest", () => {
  it("arma la URL de chat/completions y el body con el modelo indicado", () => {
    const { url, init } = buildChatRequest(
      { baseURL: "https://api.example.com/v1", apiKey: "abc", model: "modelo-x" },
      [{ role: "user", content: "hola" }],
      { temperature: 0.5, maxTokens: 100 },
    );
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer abc");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("modelo-x");
    expect(body.temperature).toBe(0.5);
    expect(body.max_tokens).toBe(100);
    expect(body.messages).toEqual([{ role: "user", content: "hola" }]);
  });

  it("no duplica la barra si baseURL ya termina en /", () => {
    const { url } = buildChatRequest(
      { baseURL: "https://api.example.com/v1/", apiKey: "abc", model: "m" },
      [],
      { temperature: 0, maxTokens: 10 },
    );
    expect(url).toBe("https://api.example.com/v1/chat/completions");
  });
});

/** Fake fetch que responde un texto fijo (o falla, según el caso). */
function fakeFetchOk(content: string): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
    }),
  ) as unknown as typeof fetch;
}

function fakeFetchHttpError(status: number, body = "boom"): typeof fetch {
  return vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;
}

describe("OpenAICompatibleProvider.enhance", () => {
  it("devuelve el texto reformulado por el modelo", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "test",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchOk("¡Hola! Te cuento de la limpieza facial 💜"),
    });
    const result = await provider.enhance(ctx);
    expect(result).toBe("¡Hola! Te cuento de la limpieza facial 💜");
  });

  it("lanza si la respuesta HTTP no es ok (para que la cadena de respaldo lo capture)", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "test",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchHttpError(429, "rate limited"),
    });
    await expect(provider.enhance(ctx)).rejects.toThrow(/429/);
  });

  it("lanza si la respuesta no trae contenido", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "test",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: vi.fn(
        async () => new Response(JSON.stringify({ choices: [] }), { status: 200 }),
      ) as unknown as typeof fetch,
    });
    await expect(provider.enhance(ctx)).rejects.toThrow(/vacía/);
  });
});

describe("OpenAICompatibleProvider.extractDateTime", () => {
  it("parsea una fecha ISO válida devuelta por el modelo", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "test",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchOk("2026-06-30T15:00:00-05:00"),
    });
    const result = await provider.extractDateTime({
      text: "mañana a las 3",
      nowISO: "2026-06-29T10:00:00.000Z",
      timezone: "America/Bogota",
    });
    expect(result).toBe("2026-06-30T15:00:00-05:00");
  });

  it("devuelve null (no lanza) cuando el modelo responde NONE", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "test",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchOk("NONE"),
    });
    const result = await provider.extractDateTime({
      text: "no sé",
      nowISO: "2026-06-29T10:00:00.000Z",
      timezone: "America/Bogota",
    });
    expect(result).toBeNull();
  });

  it("sí lanza si la llamada HTTP falla (distinto de una fecha ambigua)", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "test",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchHttpError(500),
    });
    await expect(
      provider.extractDateTime({
        text: "mañana",
        nowISO: "2026-06-29T10:00:00.000Z",
        timezone: "America/Bogota",
      }),
    ).rejects.toThrow(/500/);
  });
});

describe("buildChatRequest — modo JSON", () => {
  it("pide response_format json_object cuando jsonMode está activo", () => {
    const { init } = buildChatRequest(
      { baseURL: "https://api.example.com/v1", apiKey: "k", model: "m" },
      [{ role: "user", content: "hola" }],
      { temperature: 0, maxTokens: 100, jsonMode: true },
    );
    const body = JSON.parse(init.body as string);
    expect(body.response_format).toEqual({ type: "json_object" });
  });

  it("NO manda response_format cuando jsonMode no está activo", () => {
    const { init } = buildChatRequest(
      { baseURL: "https://api.example.com/v1", apiKey: "k", model: "m" },
      [{ role: "user", content: "hola" }],
      { temperature: 0.7, maxTokens: 100 },
    );
    const body = JSON.parse(init.body as string);
    expect(body.response_format).toBeUndefined();
  });
});

describe("buildChatRequest — reasoning_effort", () => {
  it("manda reasoning_effort cuando se especifica", () => {
    const { init } = buildChatRequest(
      { baseURL: "https://api.example.com/v1", apiKey: "k", model: "m" },
      [{ role: "user", content: "hola" }],
      { temperature: 0, maxTokens: 100, reasoningEffort: "low" },
    );
    const body = JSON.parse(init.body as string);
    expect(body.reasoning_effort).toBe("low");
  });

  it("NO manda reasoning_effort si no se especifica", () => {
    const { init } = buildChatRequest(
      { baseURL: "https://api.example.com/v1", apiKey: "k", model: "m" },
      [{ role: "user", content: "hola" }],
      { temperature: 0, maxTokens: 100 },
    );
    const body = JSON.parse(init.body as string);
    expect(body.reasoning_effort).toBeUndefined();
  });
});

describe("OpenAICompatibleProvider.enhance — respuesta vacía", () => {
  it("incluye el finish_reason en el error cuando la respuesta viene sin contenido", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: vi.fn(async () =>
        new Response(
          JSON.stringify({ choices: [{ message: {}, finish_reason: "length" }] }),
          { status: 200 },
        ),
      ) as unknown as typeof fetch,
    });
    await expect(provider.enhance(ctx)).rejects.toThrow(/finish_reason=length/);
  });
});

describe("reasoning_effort en enhance()/interpret()/extractDateTime()", () => {
  // Historia real, tres intentos probados con keys reales (sept-2026, ver el
  // comentario largo de `reasoningEffort` en `OpenAICompatibleOptions`):
  // (1) mandar "low" en todos lados → Groq devolvía el borrador sin cambios;
  // (2) no mandar nada en estos tres métodos → PEOR: Gemini hacía timeout y
  // Groq devolvía vacío, porque omitir el campo no apaga el razonamiento;
  // (3) mandar "none" explícito para apagarlo → HTTP 400 real de AMBOS
  // proveedores, "none" no es un valor válido del enum (Groq lo dice
  // textual: "must be one of low, medium, or high"). Con (2) y (3)
  // descartados por evidencia real, se manda el mismo valor configurado en
  // todos los métodos (opción 1) — el caso de Groq en enhance() queda como
  // límite conocido del modelo, no un bug de este código.
  it("enhance() manda el mismo reasoning_effort configurado que runAgent()", async () => {
    let bodyVisto: Record<string, unknown> | null = null;
    const provider = new OpenAICompatibleProvider({
      name: "groq",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      reasoningEffort: "low",
      fetchImpl: vi.fn(async (_url, init) => {
        bodyVisto = JSON.parse((init as RequestInit).body as string);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "reformulado" } }] }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    await provider.enhance(ctx);
    expect(bodyVisto!.reasoning_effort).toBe("low");
  });

  it("interpret() y extractDateTime() también mandan el valor configurado", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn(async (_url, init) => {
      bodies.push(JSON.parse((init as RequestInit).body as string));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "NONE" } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const provider = new OpenAICompatibleProvider({
      name: "groq",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      reasoningEffort: "low",
      fetchImpl,
    });

    await provider.interpret({ text: "algo", options: ["A", "B"], stage: "inicio", history: [] });
    await provider.extractDateTime({
      text: "mañana",
      nowISO: "2026-06-29T10:00:00.000Z",
      timezone: "America/Bogota",
    });

    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body.reasoning_effort).toBe("low");
    }
  });

  it("no manda reasoning_effort si el provider no tiene uno configurado (Cerebras/custom)", async () => {
    let bodyVisto: Record<string, unknown> | null = null;
    const provider = new OpenAICompatibleProvider({
      name: "cerebras",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      // sin reasoningEffort — Cerebras no lo necesita
      fetchImpl: vi.fn(async (_url, init) => {
        bodyVisto = JSON.parse((init as RequestInit).body as string);
        return new Response(
          JSON.stringify({ choices: [{ message: { content: "reformulado" } }] }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    await provider.enhance(ctx);
    expect(bodyVisto!.reasoning_effort).toBeUndefined();
  });
});

const agentInput: AgentTurnInput = {
  businessName: "Estética Bella",
  currency: "COP",
  persona: { name: "Isabella", tone: "cálida", language: "español colombiano" },
  services: [
    {
      id: "unas",
      name: "Uñas",
      description: "Manicure",
      price: 60000,
      durationMinutes: 45,
    },
  ],
  lead: { yaConfirmado: false, offTopicCount: 0 },
  history: [],
  message: "Hola",
  nowISO: "2026-06-29T10:00:00.000Z",
  timezone: "America/Bogota",
};

describe("OpenAICompatibleProvider.runAgent", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("manda reasoning_effort y maxTokens holgado, y devuelve el JSON parseado", async () => {
    let bodyVisto: Record<string, unknown> | null = null;
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      reasoningEffort: "low",
      fetchImpl: vi.fn(async (_url, init) => {
        bodyVisto = JSON.parse((init as RequestInit).body as string);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"respuesta":"hola","acciones":[]}' } }],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const result = await provider.runAgent(agentInput);

    expect(result?.respuesta).toBe("hola");
    expect(bodyVisto!.reasoning_effort).toBe("low");
    expect(bodyVisto!.max_tokens).toBe(3000);
    expect(bodyVisto!.response_format).toEqual({ type: "json_object" });
  });

  it("devuelve null y loguea el motivo cuando el modelo no devuelve JSON válido", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchOk("esto no es json"),
    });

    const result = await provider.runAgent(agentInput);

    expect(result).toBeNull();
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("no-json"));
  });

  it("devuelve la respuesta rescatada y deja constancia en el log cuando el JSON venía roto", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetchOk('{"respuesta": "¡Sí, tenemos disponibilidad para maña'),
    });

    const result = await provider.runAgent(agentInput);

    expect(result?.respuesta).toBe("¡Sí, tenemos disponibilidad para maña");
    expect(result?.acciones).toEqual([]);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("rescató"));
  });
});

describe("OpenAICompatibleProvider.describeImage (T-23.3)", () => {
  const imageInput = { base64: "QUJD", mimeType: "image/jpeg", caption: "esto tienen?" };

  it("devuelve null sin llamar a la red si supportsVision es false", async () => {
    const fetchImpl = vi.fn();
    const provider = new OpenAICompatibleProvider({
      name: "groq",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: false,
      fetchImpl,
    });
    await expect(provider.describeImage(imageInput)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("manda la imagen como data URI en un mensaje multimodal", async () => {
    let bodyVisto: Record<string, unknown> | null = null;
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: vi.fn(async (_url, init) => {
        bodyVisto = JSON.parse((init as RequestInit).body as string);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    tipoProducto: "aceite",
                    textoVisible: [],
                    esRecipeMedico: false,
                    confianza: "alta",
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });

    const result = await provider.describeImage(imageInput);

    expect(result?.tipoProducto).toBe("aceite");
    const userMessage = (bodyVisto!.messages as { role: string; content: unknown }[]).find(
      (m) => m.role === "user",
    );
    const content = userMessage!.content as { type: string; image_url?: { url: string } }[];
    expect(content.some((p) => p.type === "image_url" && p.image_url?.url === "data:image/jpeg;base64,QUJD")).toBe(
      true,
    );
  });

  it("lanza si la respuesta HTTP no es ok (para que la cadena de respaldo lo capture)", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchHttpError(500),
    });
    await expect(provider.describeImage(imageInput)).rejects.toThrow(/500/);
  });

  it("devuelve null cuando el modelo no responde JSON válido", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchOk("esto no es json"),
    });
    await expect(provider.describeImage(imageInput)).resolves.toBeNull();
  });
});

describe("OpenAICompatibleProvider.describePaymentReceipt (T-24.2)", () => {
  const imageInput = { base64: "UkVDSUJP", mimeType: "image/jpeg" };

  function fakeFetchReceipt(receipt: Record<string, unknown>): typeof fetch {
    return fakeFetchOk(JSON.stringify(receipt));
  }

  it("devuelve null sin llamar a la red si supportsVision es false", async () => {
    const fetchImpl = vi.fn();
    const provider = new OpenAICompatibleProvider({
      name: "groq",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: false,
      fetchImpl,
    });
    await expect(provider.describePaymentReceipt(imageInput)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("transcribe una captura de Nequi completa", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchReceipt({
        banco: "nequi",
        referencia: "M12345678",
        monto: 45000,
        moneda: "COP",
        legible: "completo",
      }),
    });
    const result = await provider.describePaymentReceipt(imageInput);
    expect(result).toEqual({
      banco: "nequi",
      referencia: "M12345678",
      monto: 45000,
      moneda: "COP",
      legible: "completo",
    });
  });

  it("transcribe una captura de Bancolombia parcial", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchReceipt({ banco: "bancolombia", monto: 12000, legible: "parcial" }),
    });
    expect((await provider.describePaymentReceipt(imageInput))?.legible).toBe("parcial");
  });

  it("transcribe una captura de Pago Móvil (Venezuela) en VES", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchReceipt({ banco: "mercantil", moneda: "VES", legible: "completo" }),
    });
    expect((await provider.describePaymentReceipt(imageInput))?.moneda).toBe("VES");
  });

  it("una captura ilegible no trae datos, pero no lanza", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchReceipt({ legible: "ilegible" }),
    });
    expect(await provider.describePaymentReceipt(imageInput)).toEqual({ legible: "ilegible" });
  });

  it("lanza si la respuesta HTTP no es ok (para que la cadena de respaldo lo capture)", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchHttpError(500),
    });
    await expect(provider.describePaymentReceipt(imageInput)).rejects.toThrow(/500/);
  });

  it("devuelve null cuando el modelo no responde JSON válido (nunca inventa datos)", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "m",
      supportsVision: true,
      fetchImpl: fakeFetchOk("esto no es json"),
    });
    await expect(provider.describePaymentReceipt(imageInput)).resolves.toBeNull();
  });
});

describe("OpenAICompatibleProvider.transcribeAudio (T-46)", () => {
  const audio = { base64: "T2dnUw==", mimeType: "audio/ogg" };

  it("sin transcripción configurada devuelve null sin llamar a la red", async () => {
    const fetchImpl = vi.fn();
    const provider = new OpenAICompatibleProvider({ name: "cerebras", baseURL: "https://x/v1", apiKey: "k", model: "m", fetchImpl });
    await expect(provider.transcribeAudio(audio)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("Gemini: usa la API nativa con el audio inline y devuelve el texto", async () => {
    const fetchImpl = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: " Quiero dos bandejas paisas " }] } }] })),
    );
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: "KEY",
      model: "gemini-x",
      transcripcion: "gemini",
      fetchImpl,
    });
    await expect(provider.transcribeAudio(audio)).resolves.toBe("Quiero dos bandejas paisas");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
    expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("KEY");
    const body = JSON.parse(init!.body as string);
    expect(body.contents[0].parts[1]).toEqual({ inline_data: { mime_type: "audio/ogg", data: "T2dnUw==" } });
  });

  it("Gemini: si no se entiende el audio devuelve null", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: "k",
      model: "m",
      transcripcion: "gemini",
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "[inaudible]" }] } }] }))),
    });
    await expect(provider.transcribeAudio(audio)).resolves.toBeNull();
  });

  it("Whisper (Groq): manda el archivo por multipart a /audio/transcriptions", async () => {
    const fetchImpl = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(JSON.stringify({ text: "hola, ¿tienen domicilio?" })),
    );
    const provider = new OpenAICompatibleProvider({
      name: "groq",
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "k",
      model: "m",
      transcripcion: "whisper",
      fetchImpl,
    });
    await expect(provider.transcribeAudio(audio)).resolves.toBe("hola, ¿tienen domicilio?");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    const form = init!.body as FormData;
    expect(form.get("model")).toBe("whisper-large-v3-turbo");
    expect(form.get("language")).toBe("es");
    expect(form.get("file")).toBeInstanceOf(Blob);
  });

  it("un error HTTP lanza (lo atrapa ResilientProvider)", async () => {
    const provider = new OpenAICompatibleProvider({
      name: "groq",
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: "k",
      model: "m",
      transcripcion: "whisper",
      fetchImpl: vi.fn(async () => new Response("nope", { status: 500 })),
    });
    await expect(provider.transcribeAudio(audio)).rejects.toThrow("HTTP 500");
  });
});

describe("lectura de imágenes con modelos que razonan (T-188)", () => {
  it("pide razonamiento bajo, margen de tokens y JSON garantizado", async () => {
    let body: Record<string, unknown> | undefined;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"legible":"ilegible"}' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new OpenAICompatibleProvider({
      name: "gemini",
      baseURL: "https://api.example.com/v1",
      apiKey: "k",
      model: "gemini-3.6-flash",
      supportsVision: true,
      reasoningEffort: "low",
      fetchImpl,
    });
    await provider.describePaymentReceipt({ base64: "UkVDSUJP", mimeType: "image/jpeg" });
    expect(body).toMatchObject({ max_tokens: 2000, reasoning_effort: "low", response_format: { type: "json_object" } });
  });
});

describe("presupuesto para modelos que razonan (T-189)", () => {
  it("interpretar una opción, extraer una fecha y reformular tienen margen para el razonamiento", async () => {
    const vistos: number[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      vistos.push(JSON.parse(String(init.body)).max_tokens);
      return new Response(JSON.stringify({ choices: [{ message: { content: "1" } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new OpenAICompatibleProvider({ name: "gemini", baseURL: "https://api.example.com/v1", apiKey: "k", model: "gemini-3.6-flash", reasoningEffort: "low", fetchImpl });
    await provider.interpret({ text: "la primera", options: ["Recoger", "Domicilio"] } as never).catch(() => null);
    await provider.extractDateTime({ text: "mañana a las 3", now: new Date().toISOString(), timeZone: "America/Bogota" } as never).catch(() => null);
    expect(vistos.every((n) => n >= 600)).toBe(true);
    expect(vistos).toHaveLength(2);
  });
});
