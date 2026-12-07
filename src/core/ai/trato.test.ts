/**
 * T-206: tú o usted lo elige cada negocio en el portal. Antes la regla decía
 * "de usted, salvo que el tono indique otra cosa" y la IA mezclaba ("le
 * agrego… ¿te sirve?"); y los mensajes fijos del sistema iban siempre en usted
 * aunque la tienda tuteara.
 */

import { describe, expect, it } from "vitest";

import { buildAgentSystemPrompt } from "@/core/ai/agent-prompt";
import { preguntaQueFaltaPedido, respuestaOpcionAgotada } from "@/core/ai/agent";
import type { AgentTurnInput } from "@/core/ai/provider";
import { quitarTratamientoAdivinado, tratoAlCliente, tratoDe } from "@/core/ai/trato";
import { parseBusinessConfig } from "@/core/config-schema";
import { mensajeAlCliente } from "@/core/engine/atencion-humana";
import { respuestaDetalleInvalido } from "@/core/engine/detalles";
import type { BusinessConfig, Lead, Service } from "@/core/types";

describe("T-115b: quitarTratamientoAdivinado", () => {
  it.each([
    ["¡Muchas gracias, don/doña Valero!", "¡Muchas gracias, Valero!"],
    ["Hola doña/don Ana, ¿qué le provoca?", "Hola Ana, ¿qué le provoca?"],
    ["Listo, señor(a) Pérez.", "Listo, Pérez."],
    ["Gracias, sr./sra. Gómez", "Gracias, Gómez"],
  ])("«%s» → «%s»", (antes, despues) => {
    expect(quitarTratamientoAdivinado(antes)).toBe(despues);
  });

  it("no toca un «don» de verdad ni otras palabras", () => {
    expect(quitarTratamientoAdivinado("Don Pedro le manda saludos")).toBe("Don Pedro le manda saludos");
    expect(quitarTratamientoAdivinado("Tenemos donas y doñas recetas")).toBe("Tenemos donas y doñas recetas");
  });
});

const jean: Service = {
  id: "jean",
  name: "Jean de prueba",
  description: "",
  price: 10,
  modo: "pedido",
  variantes: { nombre: "Talla", opciones: ["6", "8", "10"] },
  stockPorOpcion: { "6": 0, "8": 2, "10": 20 },
};
const base = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  services: [jean],
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
  followUps: [],
  pedidos: { enabled: true, pregunta: "¿Recoger o envío?", opciones: ["Recoger", "Envío"], mensajeCierre: "Regálame tus datos." },
} as unknown as BusinessConfig;
const conTrato = (trato?: "usted" | "tu"): BusinessConfig => ({
  ...base,
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español", ...(trato && { trato }) } },
});

describe("T-206: la regla de trato para la IA", () => {
  it("sin elegir, de usted (lo de siempre); con «tu», tutea, con ejemplos de cada forma", () => {
    expect(tratoDe(conTrato())).toBe("usted");
    expect(tratoAlCliente()).toContain("trátalo de usted en TODOS los mensajes");
    expect(tratoAlCliente("tu")).toContain("tutéalo (tú) en TODOS los mensajes");
    expect(tratoAlCliente("tu")).toContain("nunca «usted», «le», «su»");
    // El voseo sigue prohibido en los dos.
    expect(tratoAlCliente("tu")).toContain("Nunca uses voseo");
  });

  it("el prompt del agente usa el trato del negocio, no el texto del tono", () => {
    const input = {
      businessName: "Jeans",
      currency: "COP",
      persona: { name: "Ana", tone: "cálida", language: "español", trato: "tu" },
      services: [],
      lead: {},
      history: [],
      message: "hola",
      nowISO: new Date().toISOString(),
      timezone: "America/Bogota",
    } as unknown as AgentTurnInput;
    const prompt = buildAgentSystemPrompt(input);
    expect(prompt).toContain("tutéalo (tú)");
    expect(prompt).not.toContain("salvo que el tono del negocio indique otra cosa");
  });

  it("Zod acepta «usted» y «tu» y rechaza otra cosa", () => {
    expect(parseBusinessConfig(conTrato("tu"))).not.toBeNull();
    const vos = { ...base, personas: { whatsapp: { name: "Ana", tone: "x", language: "y", trato: "vos" } } };
    expect(parseBusinessConfig(vos)).toBeNull();
  });
});

describe("T-206: los mensajes fijos del flujo de tienda siguen el trato", () => {
  const lead = { items: [{ serviceId: "jean", cantidad: 1, variante: "10" }] } as unknown as Lead;

  it("talla agotada, opción que no existe y «¿algo más?»", () => {
    expect(respuestaOpcionAgotada(jean, "6", "Jean de prueba", "tu")).toContain("¿Cuál te sirve?");
    expect(respuestaOpcionAgotada(jean, "6", "Jean de prueba")).toContain("¿Cuál le sirve?");
    expect(respuestaDetalleInvalido(jean, "20", "Jean de prueba", "tu")).toContain("quieres el Jean de prueba");
    expect(preguntaQueFaltaPedido(lead, conTrato("tu"))).toBe("¿Quieres agregar algo más a tu pedido o te pido los datos para cerrarlo?");
    expect(preguntaQueFaltaPedido(lead, conTrato())).toBe("¿Desea agregar algo más a su pedido o le pido los datos para cerrarlo?");
  });

  it("pasar a una persona", () => {
    expect(mensajeAlCliente(conTrato("tu"))).toContain("te escribe una persona");
    expect(mensajeAlCliente(conTrato())).toContain("le escribe una persona");
  });
});
