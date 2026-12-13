import { describe, expect, it } from "vitest";
import {
  enAtencionHumana,
  esPausaDeLaApp,
  finDeLaPausa,
  HORAS_ATENCION_HUMANA,
  olvidarPausaVencida,
  pausaNuevaDuranteElTurno,
  mensajeAlCliente,
  pideHablarConPersona,
  textoAvisoDuena,
} from "@/core/engine/atencion-humana";
import type { BusinessConfig, Lead } from "@/core/types";

describe("pideHablarConPersona", () => {
  it.each([
    "quiero hablar con una persona",
    "Puedo hablar con alguien real?",
    "me comunica con un asesor por favor",
    "necesito hablar con la dueña",
    "pásame con el dueño",
    "no quiero hablar con un bot",
    "eres un robot? quiero un humano",
    "hablar con un agente",
    "¿puedo hablar con el encargado?",
  ])("«%s» sí", (texto) => {
    expect(pideHablarConPersona(texto)).toBe(true);
  });

  it.each([
    "hola, quiero 2 netflix",
    "la persona que va a recoger es mi hermana",
    "¿el dueño del perfil puede cambiar la clave?",
    "gracias, muy amable",
    "para 4 personas",
  ])("«%s» no", (texto) => {
    expect(pideHablarConPersona(texto)).toBe(false);
  });
});

describe("enAtencionHumana", () => {
  const ahora = new Date("2026-11-27T20:00:00.000Z");
  const lead = (desde?: string) => ({ atencionHumanaDesde: desde }) as Lead;

  it("mientras no pasen las horas de pausa, el asistente no responde", () => {
    expect(enAtencionHumana(lead("2026-11-27T19:00:00.000Z"), ahora)).toBe(true);
  });

  it(`después de ${HORAS_ATENCION_HUMANA} horas vuelve solo (por si la dueña se olvida de reactivarlo)`, () => {
    expect(enAtencionHumana(lead("2026-11-27T07:00:00.000Z"), ahora)).toBe(false);
  });

  it("sin pausa, responde", () => {
    expect(enAtencionHumana(lead(undefined), ahora)).toBe(false);
    expect(enAtencionHumana(null, ahora)).toBe(false);
  });
});

describe("textos", () => {
  const config = { name: "Streaming VE" } as BusinessConfig;

  it("al cliente: le avisa que le escribe una persona, sin prometer una hora", () => {
    expect(mensajeAlCliente(config)).toContain("Streaming VE");
    expect(mensajeAlCliente(config).toLowerCase()).toContain("persona");
  });

  it("a la dueña: quién, el link para escribirle y que el asistente se calla en esa conversación", () => {
    const texto = textoAvisoDuena(config, { contact: "584125550101", name: "Carla" } as Lead, "quiero hablar con alguien");
    expect(texto).toContain("Carla");
    expect(texto).toContain("wa.me/584125550101");
    expect(texto).toContain("«quiero hablar con alguien»");
    expect(texto).toContain(`${HORAS_ATENCION_HUMANA} horas`);
  });

  it("en Instagram no hay link de WhatsApp", () => {
    const texto = textoAvisoDuena(config, { contact: "17841400000000", channel: "instagram" } as Lead, "un humano");
    expect(texto).not.toContain("wa.me");
    expect(texto).toContain("Instagram");
  });
});

describe("inicioPausasVigentes", () => {
  it("es 12 horas antes de ahora", async () => {
    const { inicioPausasVigentes } = await import("@/core/engine/atencion-humana");
    expect(inicioPausasVigentes(new Date("2026-11-27T20:00:00.000Z"))).toBe("2026-11-27T08:00:00.000Z");
  });
});

describe("T-240: pausa corta (la dueña escribe desde la app) y pausa larga", () => {
  const ahora = new Date("2026-12-13T15:00:00Z");
  const hace = (min: number) => new Date(ahora.getTime() - min * 60_000).toISOString();
  const en = (min: number) => new Date(ahora.getTime() + min * 60_000).toISOString();

  it("con `hasta`, la pausa vence ahí y no a las 12 horas", () => {
    const lead = { atencionHumanaDesde: hace(30), atencionHumanaHasta: en(30) };
    expect(enAtencionHumana(lead, ahora)).toBe(true);
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 31 * 60_000))).toBe(false);
    expect(esPausaDeLaApp(lead)).toBe(true);
  });

  it("sin `hasta`, es la larga de siempre", () => {
    const lead = { atencionHumanaDesde: hace(30) };
    expect(finDeLaPausa(lead)).toBe(Date.parse(hace(30)) + HORAS_ATENCION_HUMANA * 3600_000);
    expect(esPausaDeLaApp(lead)).toBe(false);
  });

  it("un `hasta` anterior al `desde` es de una pausa vieja: manda la larga nueva", () => {
    // Pausa corta de ayer en la base; hoy el cliente pidió una persona.
    const lead = { atencionHumanaDesde: hace(10), atencionHumanaHasta: "2026-12-12T11:00:00Z" };
    expect(enAtencionHumana(lead, ahora)).toBe(true);
    expect(esPausaDeLaApp(lead)).toBe(false);
  });

  it("sin fechas o con fechas rotas no hay pausa", () => {
    expect(finDeLaPausa(null)).toBeNull();
    expect(finDeLaPausa({})).toBeNull();
    expect(enAtencionHumana({ atencionHumanaDesde: "no es fecha" }, ahora)).toBe(false);
  });

  it("olvidarPausaVencida borra las fechas solo si la pausa ya venció", () => {
    const vencida = { ...leadBase, atencionHumanaDesde: hace(120), atencionHumanaHasta: hace(60) };
    olvidarPausaVencida(vencida, ahora);
    expect(vencida.atencionHumanaDesde).toBeUndefined();
    expect(vencida.atencionHumanaHasta).toBeUndefined();

    const vigente = { ...leadBase, atencionHumanaDesde: hace(10), atencionHumanaHasta: en(50) };
    olvidarPausaVencida(vigente, ahora);
    expect(vigente.atencionHumanaHasta).toBe(en(50));
  });

  it("pausaNuevaDuranteElTurno: solo la que empezó después del inicio del turno", () => {
    const inicio = new Date(ahora.getTime() - 5000);
    // La dueña escribió desde la app mientras la IA pensaba.
    expect(pausaNuevaDuranteElTurno({ atencionHumanaDesde: hace(0), atencionHumanaHasta: en(60) }, inicio, ahora)).toBe(true);
    // La que puso el propio turno (el cliente pidió una persona) empieza en el inicio.
    expect(pausaNuevaDuranteElTurno({ atencionHumanaDesde: inicio.toISOString() }, inicio, ahora)).toBe(false);
    // Sin pausa, o una vieja ya vencida.
    expect(pausaNuevaDuranteElTurno(null, inicio, ahora)).toBe(false);
    expect(pausaNuevaDuranteElTurno({ atencionHumanaDesde: hace(120), atencionHumanaHasta: hace(60) }, inicio, ahora)).toBe(false);
  });
});

const leadBase: Lead = {
  id: "l1",
  businessSlug: "tienda",
  channel: "whatsapp",
  contact: "573001234567",
  state: "nuevo",
  stage: "inicio",
  createdAt: "2026-12-13T10:00:00Z",
  updatedAt: "2026-12-13T10:00:00Z",
  lastInboundAt: "2026-12-13T10:00:00Z",
  followUpsSent: [],
};
