/**
 * T-221: fuera del horario de atención no se toman pedidos (si el negocio lo
 * eligió). Se responde lo que pregunten y se dice a qué hora abre.
 */
import { describe, expect, it } from "vitest";
import { runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import { estadoAtencion } from "@/core/engine/horarios";
import { cerradoParaPedidos, mensajeCerrado } from "@/core/engine/fuera-de-horario";
import { respond } from "@/core/engine/responder";
import type { BusinessConfig, DiaAtencion, IncomingMessage, Lead, PersonaConfig } from "@/core/types";

/** Lunes a sábado 11:00-22:00; domingo cerrado. */
const HORARIO: DiaAtencion[] = [
  { dow: 0, abierto: false, tramos: [] },
  ...[1, 2, 3, 4, 5, 6].map((dow) => ({ dow, abierto: true, tramos: [{ desde: "11:00", hasta: "22:00" }] })),
];
const TZ = "America/Bogota";
/** Bogotá es UTC-5: 2026-12-07 es lunes. */
const bogota = (local: string) => new Date(`${local}-05:00`);

describe("estadoAtencion", () => {
  it("abierto dentro de un tramo", () => {
    expect(estadoAtencion(HORARIO, bogota("2026-12-07T13:00:00").toISOString(), TZ)).toEqual({ abierto: true });
  });

  it("antes de abrir: hoy", () => {
    expect(estadoAtencion(HORARIO, bogota("2026-12-07T08:00:00").toISOString(), TZ)).toEqual({ abierto: false, abre: "hoy a las 11:00 a. m." });
  });

  it("después de cerrar: mañana", () => {
    expect(estadoAtencion(HORARIO, bogota("2026-12-07T23:30:00").toISOString(), TZ)).toEqual({ abierto: false, abre: "mañana a las 11:00 a. m." });
  });

  it("el sábado de noche, con el domingo cerrado, abre el lunes", () => {
    expect(estadoAtencion(HORARIO, bogota("2026-12-12T22:30:00").toISOString(), TZ)).toEqual({ abierto: false, abre: "el lunes a las 11:00 a. m." });
  });

  it("la hora de cierre ya es cerrado", () => {
    expect(estadoAtencion(HORARIO, bogota("2026-12-07T22:00:00").toISOString(), TZ).abierto).toBe(false);
  });

  it("con dos tramos, entre uno y otro dice cuándo vuelve a abrir hoy", () => {
    const partido: DiaAtencion[] = [{ dow: 1, abierto: true, tramos: [{ desde: "11:00", hasta: "15:00" }, { desde: "18:00", hasta: "22:00" }] }];
    expect(estadoAtencion(partido, bogota("2026-12-07T16:00:00").toISOString(), TZ)).toEqual({ abierto: false, abre: "hoy a las 6:00 p. m." });
  });

  it("sin horarios, o sin ningún día abierto, se atiende", () => {
    const ahora = bogota("2026-12-07T03:00:00").toISOString();
    expect(estadoAtencion(undefined, ahora, TZ)).toEqual({ abierto: true });
    expect(estadoAtencion([{ dow: 1, abierto: false, tramos: [] }], ahora, TZ)).toEqual({ abierto: true });
  });
});

const config: BusinessConfig = {
  slug: "resto",
  name: "Restaurante de prueba",
  currency: "COP",
  locale: "es-CO",
  timezone: TZ,
  services: [
    { id: "bandeja", name: "Bandeja paisa", description: "Plato fuerte", price: 28000, modo: "pedido" },
    { id: "limonada", name: "Limonada de coco", description: "Bebida", price: 8000, modo: "pedido" },
  ],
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
  horarios: HORARIO,
  pedidos: { enabled: true, pregunta: "¿Domicilio o recoge?", opciones: ["Domicilio", "Recoger"], soloEnHorario: true },
};

const noche = bogota("2026-12-07T23:30:00");
const mediodia = bogota("2026-12-07T13:00:00");
const msg = (text: string, now: Date): IncomingMessage => ({ channel: "mock", businessSlug: "resto", from: "573000000001", text, timestamp: now.toISOString() });

describe("cerradoParaPedidos", () => {
  it("solo si el negocio lo eligió", () => {
    expect(cerradoParaPedidos(config, noche)).toBe("mañana a las 11:00 a. m.");
    expect(cerradoParaPedidos(config, mediodia)).toBeNull();
    expect(cerradoParaPedidos({ ...config, pedidos: { ...config.pedidos!, soloEnHorario: undefined } }, noche)).toBeNull();
  });

  it("el mensaje respeta el trato", () => {
    expect(mensajeCerrado("mañana a las 11:00 a. m.")).toContain("le tomamos el pedido");
    expect(mensajeCerrado("mañana a las 11:00 a. m.", "tu")).toContain("te tomamos el pedido");
  });
});

describe("T-221 sin IA", () => {
  it("cerrado: da el precio, dice a qué hora abre y no empieza el pedido", () => {
    const hola = respond(null, msg("Hola", noche), config, noche);
    const r = respond(hola.lead, msg("Bandeja paisa", noche), config, noche);
    const texto = r.messages.map((m) => m.text).join("\n");
    expect(texto).toMatch(/Bandeja paisa: \$\s28\.000/);
    expect(texto).toContain("En este momento estamos cerrados 🙏 Abrimos mañana a las 11:00 a. m.");
    expect(r.lead.stage).toBe("menu_enviado");
    expect(r.lead.serviceId).toBeUndefined();
  });

  it("abierto: el pedido sigue como siempre", () => {
    const hola = respond(null, msg("Hola", mediodia), config, mediodia);
    const r = respond(hola.lead, msg("Bandeja paisa", mediodia), config, mediodia);
    expect(r.lead.stage).toBe("esperando_nombre");
  });

  it("un carrito armado antes del cierre no se confirma cerrado, pero se conserva", () => {
    let lead: Lead | null = null;
    for (const t of ["Hola", "Bandeja paisa", "Ana", "1", "no, eso es todo", "Recoger"]) lead = respond(lead, msg(t, mediodia), config, mediodia).lead;
    expect(lead!.stage).toBe("esperando_confirmacion");
    const r = respond(lead, msg("sí", noche), config, noche);
    expect(r.messages[0].text).toContain("estamos cerrados");
    expect(r.lead.stage).toBe("esperando_confirmacion");
    expect(r.lead.items).toEqual([{ serviceId: "bandeja", cantidad: 1 }]);
  });
});

describe("T-221 con IA", () => {
  const persona: PersonaConfig = { name: "Carlos", tone: "amable", language: "español" };
  function llmQueResponde(r: AgentResponse, vistos: AgentTurnInput[] = []): ILLMProvider {
    return {
      async enhance(ctx) { return ctx.draftResponse; },
      async extractDateTime() { return null; },
      async interpret() { return null; },
      async runAgent(input) { vistos.push(input); return r; },
    };
  }

  it("la IA sabe que está cerrado, y si igual anota el pedido se descarta y se dice a qué hora abre", async () => {
    const vistos: AgentTurnInput[] = [];
    const llm = llmQueResponde(
      { respuesta: "¡Listo! Le anoté una bandeja paisa 😊", acciones: [{ tipo: "elegir_servicio", servicioId: "bandeja" }, { tipo: "guardar_cantidad", servicioId: "bandeja", cantidad: 1 }] },
      vistos,
    );
    const r = await runAgentTurn(null, msg("quiero una bandeja paisa", noche), config, llm, persona, [], noche);
    expect(vistos[0].cerradoHasta).toBe("mañana a las 11:00 a. m.");
    expect(r!.lead.items ?? []).toEqual([]);
    expect(r!.messages[0].text).toBe("En este momento estamos cerrados 🙏 Abrimos mañana a las 11:00 a. m. A esa hora con gusto le tomamos el pedido.");
  });

  it("cerrado, una pregunta se responde normal", async () => {
    const llm = llmQueResponde({ respuesta: "La bandeja paisa cuesta $28.000. Abrimos mañana a las 11:00 a. m.", acciones: [] });
    const r = await runAgentTurn(null, msg("cuánto vale la bandeja?", noche), config, llm, persona, [], noche);
    expect(r!.messages[0].text).toContain("cuesta $28.000");
  });

  it("abierto, la IA no recibe el aviso y el pedido se anota", async () => {
    const vistos: AgentTurnInput[] = [];
    const llm = llmQueResponde({ respuesta: "Anotada.", acciones: [{ tipo: "guardar_cantidad", servicioId: "bandeja", cantidad: 1 }] }, vistos);
    const r = await runAgentTurn(null, msg("quiero una bandeja paisa", mediodia), config, llm, persona, [], mediodia);
    expect(vistos[0].cerradoHasta).toBeUndefined();
    expect(r!.lead.items).toEqual([{ serviceId: "bandeja", cantidad: 1 }]);
  });
});
