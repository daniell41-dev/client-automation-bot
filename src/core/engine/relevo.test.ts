import { describe, expect, it, vi } from "vitest";
import type { ConversationTurn, Lead } from "@/core/types";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import { RELEVO_MAX_MIN, esCierre, idDeRelevo, relevoPendiente, retomarChats } from "@/core/engine/relevo";

const ahora = new Date("2026-12-13T16:00:00Z");
const hace = (min: number) => new Date(ahora.getTime() - min * 60_000).toISOString();

/** La dueña escribió hace 70 min; con la pausa de 1 h, venció hace 10. */
const lead = (cambios: Partial<Lead> = {}): Lead => ({
  id: "l1",
  businessSlug: "tienda-jeans",
  channel: "whatsapp",
  contact: "573009998877",
  state: "interesado",
  stage: "carrito_abierto",
  createdAt: hace(300),
  updatedAt: hace(70),
  lastInboundAt: hace(90),
  followUpsSent: [],
  atencionHumanaDesde: hace(70),
  atencionHumanaHasta: hace(10),
  ...cambios,
});

const historial: ConversationTurn[] = [
  { role: "user", text: "Hola, ¿tienen el jean baggy en talla 10?", timestamp: hace(95) },
  { role: "assistant", text: "¡Hola! Sí, nos quedan 3 a $45.000. ¿Se lo aparto?", timestamp: hace(94) },
  { role: "user", text: "¿Me hacen descuento si llevo 2?", timestamp: hace(90) },
  { role: "assistant", text: "Te dejo los 2 en 80 mil, ya te confirmo el envío", timestamp: hace(70), autor: "duena" },
  { role: "user", text: "Listo, ¿y cuánto sale el envío a Envigado?", timestamp: hace(40) },
  { role: "user", text: "¿Llega mañana?", timestamp: hace(38) },
];

describe("relevoPendiente (T-240)", () => {
  it("la pausa de la app venció y el cliente quedó esperando: se le contesta todo lo que dejó, en un solo mensaje", () => {
    expect(relevoPendiente(lead(), historial, ahora)).toEqual({
      texto: "Listo, ¿y cuánto sale el envío a Envigado?\n¿Llega mañana?",
      timestamp: hace(38),
      turnos: 2,
    });
  });

  it("mientras la pausa siga vigente, nada: la dueña puede estar escribiendo", () => {
    expect(relevoPendiente(lead({ atencionHumanaHasta: hace(-5) }), historial, ahora)).toBeNull();
  });

  it("si el último mensaje es del negocio (ella o el asistente ya contestaron), nada", () => {
    const contestado = [...historial, { role: "assistant" as const, text: "Mañana llega", timestamp: hace(30), autor: "duena" as const }];
    expect(relevoPendiente(lead(), contestado, ahora)).toBeNull();
  });

  it(`pasadas ${RELEVO_MAX_MIN / 60} h desde que venció (cron caído), ya no se contesta solo`, () => {
    const vieja = lead({ atencionHumanaDesde: hace(RELEVO_MAX_MIN + 70), atencionHumanaHasta: hace(RELEVO_MAX_MIN + 10) });
    expect(relevoPendiente(vieja, historial, ahora)).toBeNull();
  });

  it("la pausa larga (Tomar chat o \"quiero una persona\") no se retoma sola", () => {
    expect(relevoPendiente(lead({ atencionHumanaDesde: hace(13 * 60), atencionHumanaHasta: undefined }), historial, ahora)).toBeNull();
  });

  it("si la charla la empezó ella (el asistente nunca le habló a ese contacto), no entra solo", () => {
    const deElla: ConversationTurn[] = [
      { role: "assistant", text: "Hola Juan, ¿me trae la mercancía el lunes?", timestamp: hace(70), autor: "duena" },
      { role: "user", text: "Sí señora, ¿a qué hora?", timestamp: hace(40) },
    ];
    expect(relevoPendiente(lead(), deElla, ahora)).toBeNull();
  });

  it.each([
    ["un gracias", "Muchas gracias!!"],
    ["un ok con emoji", "ok 👍"],
    ["solo un emoji", "🙏"],
    ["varias palabras de cierre", "listo, mil gracias, muy amable"],
  ])("no contesta %s", (_caso, texto) => {
    const conCierre: ConversationTurn[] = [...historial.slice(0, 4), { role: "user", text: texto, timestamp: hace(40) }];
    expect(relevoPendiente(lead(), conCierre, ahora)).toBeNull();
  });

  it("no contesta algo que es solo una foto o un audio sin texto", () => {
    const soloFoto: ConversationTurn[] = [...historial.slice(0, 4), { role: "user", text: "[foto]", timestamp: hace(40) }];
    expect(relevoPendiente(lead(), soloFoto, ahora)).toBeNull();
  });

  it("una foto con una pregunta sí se contesta (con la pregunta)", () => {
    const fotoYTexto: ConversationTurn[] = [
      ...historial.slice(0, 4),
      { role: "user", text: "[foto]", timestamp: hace(41) },
      { role: "user", text: "¿Tienen este en azul?", timestamp: hace(40) },
    ];
    expect(relevoPendiente(lead(), fotoYTexto, ahora)).toMatchObject({ texto: "¿Tienen este en azul?", turnos: 2 });
  });
});

describe("esCierre", () => {
  it.each(["gracias", "Ok", "okey gracias 😊", "Dale, perfecto", "a la orden", "👍👍"])("«%s» no pide respuesta", (t) => {
    expect(esCierre(t)).toBe(true);
  });
  // "Sí" contesta una pregunta de la dueña ("¿se la aparto?"): ahí hay que seguir.
  it.each(["sí", "claro, apártemela", "ok, ¿y el envío?", "gracias, ¿tienen talla 12?"])("«%s» sí pide respuesta", (t) => {
    expect(esCierre(t)).toBe(false);
  });
});

describe("retomarChats", () => {
  it("saca del historial los mensajes sueltos del cliente y los manda a contestar como uno", async () => {
    const sesiones = new SessionMemoryRepository();
    const sesion = await sesiones.getOrCreate("tienda-jeans", "573009998877", "whatsapp");
    sesion.history = [...historial];
    await sesiones.save(sesion);
    const contestar = vi.fn(async () => {});

    const n = await retomarChats([lead()], sesiones, ahora, contestar);

    expect(n).toBe(1);
    expect(contestar).toHaveBeenCalledWith(
      expect.objectContaining({ id: "l1" }),
      expect.objectContaining({ texto: "Listo, ¿y cuánto sale el envío a Envigado?\n¿Llega mañana?" }),
    );
    // El camino normal los vuelve a anotar juntos: si quedaran, la IA vería cada pregunta dos veces.
    const despues = await sesiones.getOrCreate("tienda-jeans", "573009998877", "whatsapp");
    expect(despues.history).toHaveLength(4);
    expect(despues.history.at(-1)).toMatchObject({ autor: "duena" });
  });

  it("los leads sin pausa de la app ni se leen", async () => {
    const sesiones = new SessionMemoryRepository();
    const leer = vi.spyOn(sesiones, "getOrCreate");
    const sinPausa = lead({ atencionHumanaDesde: undefined, atencionHumanaHasta: undefined });
    expect(await retomarChats([sinPausa], sesiones, ahora, vi.fn())).toBe(0);
    expect(leer).not.toHaveBeenCalled();
  });

  it("respeta el tope por corrida", async () => {
    const sesiones = new SessionMemoryRepository();
    const leads = ["1", "2", "3"].map((n) => lead({ id: `l${n}`, contact: `57300000000${n}` }));
    for (const l of leads) {
      const s = await sesiones.getOrCreate(l.businessSlug, l.contact, "whatsapp");
      s.history = [...historial];
      await sesiones.save(s);
    }
    const contestar = vi.fn(async () => {});
    expect(await retomarChats(leads, sesiones, ahora, contestar, 2)).toBe(2);
    expect(contestar).toHaveBeenCalledTimes(2);
  });
});

describe("idDeRelevo", () => {
  it("es el mismo para el mismo pendiente (la deduplicación del webhook no lo contesta dos veces)", () => {
    expect(idDeRelevo({ id: "l1" }, { timestamp: hace(38) })).toBe(idDeRelevo({ id: "l1" }, { timestamp: hace(38) }));
    expect(idDeRelevo({ id: "l1" }, { timestamp: hace(38) })).not.toBe(idDeRelevo({ id: "l1" }, { timestamp: hace(37) }));
  });
});
