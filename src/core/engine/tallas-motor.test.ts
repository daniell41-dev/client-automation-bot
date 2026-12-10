/**
 * T-219: el motor sin IA pide la talla y no anota una agotada.
 *
 * Cuando un negocio llega al tope de IA del mes, toda la conversación la
 * atiende este motor. Antes no pedía la talla: la dueña de una tienda de ropa
 * recibía "2x Bermuda R0134" sin saber en qué talla.
 */
import { describe, expect, it } from "vitest";
import { respond } from "@/core/engine/responder";
import { detalleEnFrase } from "@/core/engine/detalles";
import type { BusinessConfig, IncomingMessage, Lead, Service } from "@/core/types";

const bermuda: Service = {
  id: "bermuda-r0134",
  name: "Bermuda con rotos",
  referencia: "R0134",
  description: "Bermuda de prueba",
  price: 75000,
  modo: "pedido",
  variantes: { nombre: "Talla", opciones: ["8", "10", "12", "16"] },
  stockPorOpcion: { "8": 2, "10": 0, "12": 3, "16": 0 },
  stock: 5,
};

const camiseta: Service = {
  id: "camiseta",
  name: "Camiseta básica",
  description: "Camiseta de prueba",
  price: 30000,
  modo: "pedido",
};

const agotada: Service = {
  id: "falda",
  name: "Falda corta",
  description: "Falda de prueba",
  price: 50000,
  modo: "pedido",
  variantes: { nombre: "Talla", opciones: ["S", "M"] },
  stockPorOpcion: { S: 0, M: 0 },
  stock: 0,
};

const config: BusinessConfig = {
  slug: "tienda",
  name: "Tienda de prueba",
  currency: "COP",
  locale: "es-CO",
  services: [bermuda, camiseta, agotada],
  messages: {
    welcome: "¡Hola! ¿Qué está buscando?",
    askName: "¿A nombre de quién va el pedido?",
    askDate: "¿Qué día?",
    askConfirm: "¿Confirmo?",
    serviceInfo: "{{servicio}}: {{precio}}",
    captured: "Listo",
    fallback: "No le entendí, ¿me lo repite?",
  },
  followUps: [],
};

const now = new Date("2026-12-08T15:00:00.000Z");
const msg = (text: string): IncomingMessage => ({
  channel: "mock",
  businessSlug: "tienda",
  from: "57300000000",
  text,
  timestamp: now.toISOString(),
});

/** Corre los mensajes en orden y devuelve el lead y el texto de la última respuesta. */
function conversar(textos: string[], cfg: BusinessConfig = config): { lead: Lead; texto: string } {
  let lead: Lead | null = null;
  let texto = "";
  for (const t of textos) {
    const r = respond(lead, msg(t), cfg, now);
    lead = r.lead;
    texto = r.messages.map((m) => m.text).join("\n");
  }
  return { lead: lead!, texto };
}

describe("T-219: el motor sin IA pide la talla", () => {
  it("después de la cantidad pregunta la talla y ofrece solo las que tienen unidades", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2"]);
    expect(lead.stage).toBe("esperando_detalle");
    expect(texto).toContain("¿En qué talla quiere");
    expect(texto).toContain("Tenemos: 8, 12.");
    expect(lead.items).toEqual([{ serviceId: "bermuda-r0134", cantidad: 2 }]);
  });

  it("anota la talla que el cliente dice en una frase", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2", "la 12 por favor"]);
    expect(lead.items).toEqual([{ serviceId: "bermuda-r0134", cantidad: 2, variante: "12" }]);
    expect(lead.stage).toBe("carrito_abierto");
    expect(texto).toContain("¿Quiere agregar algo más");
  });

  it("toma la talla que viene junto con la cantidad", () => {
    const { lead } = conversar(["Hola", "Bermuda con rotos", "Ana", "2 de la talla 12"]);
    expect(lead.items).toEqual([{ serviceId: "bermuda-r0134", cantidad: 2, variante: "12" }]);
  });

  it("no anota una talla agotada: dice cuáles hay y sigue esperando", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2", "16"]);
    expect(texto).toContain("La talla 16 del Bermuda con rotos Ref R0134 está agotada. Tenemos: 8 y 12.");
    expect(lead.stage).toBe("esperando_detalle");
    expect(lead.items).toEqual([{ serviceId: "bermuda-r0134", cantidad: 2 }]);
  });

  it("tampoco la anota si viene en la misma frase que la cantidad", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2 de la 16"]);
    expect(texto).toContain("está agotada");
    expect(lead.items?.some((i) => i.variante === "16")).toBe(false);
  });

  it("T-229: no anota más unidades de las que quedan en la talla: dice cuántas hay", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "5", "8"]);
    expect(texto).toContain("De la talla 8 del Bermuda con rotos Ref R0134 solo nos quedan 2 unidades.");
    expect(lead.stage).toBe("esperando_detalle");
    expect(lead.items?.some((i) => i.variante === "8")).toBe(false);
  });

  it("una talla que no existe se vuelve a preguntar", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2", "la 40"]);
    expect(texto).toContain("No tenemos esa talla");
    expect(lead.stage).toBe("esperando_detalle");
  });

  it("no deja cerrar el pedido mientras a una línea le falte la talla", () => {
    // Llega a "¿algo más?" con la camiseta, agrega la bermuda y dice que ya terminó sin dar talla.
    let lead = conversar(["Hola", "Camiseta básica", "Ana", "1", "Bermuda con rotos", "3"]).lead;
    expect(lead.stage).toBe("esperando_detalle");
    const r = respond(lead, msg("no, eso es todo"), config, now);
    lead = r.lead;
    expect(lead.stage).toBe("esperando_detalle");
    expect(lead.items?.find((i) => i.serviceId === "bermuda-r0134")?.variante).toBeUndefined();
  });

  it("sumar más unidades de una talla ya pedida no pisa las anteriores", () => {
    const { lead } = conversar([
      "Hola",
      "Bermuda con rotos",
      "Ana",
      "2",
      "12",
      "Bermuda con rotos",
      "1",
      "12",
    ]);
    expect(lead.items).toEqual([{ serviceId: "bermuda-r0134", cantidad: 3, variante: "12" }]);
  });

  it("un producto agotado en todas las tallas no se empieza a pedir (T-222: se avisa al elegirlo)", () => {
    const { lead, texto } = conversar(["Hola", "Camiseta básica", "Ana", "1", "Falda corta"]);
    expect(texto).toContain("se nos agotó");
    expect(lead.items).toEqual([{ serviceId: "camiseta", cantidad: 1 }]);
    expect(lead.stage).toBe("carrito_abierto");
  });

  it("un producto sin tallas sigue igual que antes", () => {
    const { lead } = conversar(["Hola", "Camiseta básica", "Ana", "2"]);
    expect(lead.items).toEqual([{ serviceId: "camiseta", cantidad: 2 }]);
    expect(lead.stage).toBe("carrito_abierto");
  });

  it("entiende la referencia del producto", () => {
    const { lead } = conversar(["Hola", "mandame la R0134"]);
    expect(lead.serviceId).toBe("bermuda-r0134");
    expect(lead.stage).toBe("esperando_nombre");
  });

  it("habla de tú si el negocio lo eligió", () => {
    const tu: BusinessConfig = { ...config, personas: { whatsapp: { name: "Ana", tone: "", language: "", trato: "tu" } } };
    const { texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2", "16"], tu);
    expect(texto).toContain("¿Cuál te sirve?");
  });
});

describe("detalleEnFrase (T-219)", () => {
  it("lee la opción dentro de una frase y descuenta el número de la cantidad", () => {
    expect(detalleEnFrase(bermuda, "la 12 porfa").variante).toBe("12");
    expect(detalleEnFrase(bermuda, "2 de la 12", 2).variante).toBe("12");
    expect(detalleEnFrase(bermuda, "talla 8").variante).toBe("8");
  });

  it("no elige si calzan dos opciones o ninguna", () => {
    expect(detalleEnFrase(bermuda, "la 8 o la 12").variante).toBeUndefined();
    expect(detalleEnFrase(bermuda, "la grande").variante).toBeUndefined();
    // "120" no es "12".
    expect(detalleEnFrase(bermuda, "120").variante).toBeUndefined();
  });
});

describe("T-219: varias tallas en un mensaje", () => {
  it("el motor no promete anotar varias de una vez", () => {
    const { texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2"]);
    expect(texto).not.toContain("Si quiere varias");
  });

  it("si nombra dos tallas, le pide una a la vez en vez de decir que no existe", () => {
    const { lead, texto } = conversar(["Hola", "Bermuda con rotos", "Ana", "2", "1 de la 8 y 1 de la 12"]);
    expect(texto).toContain("Anotemos una a la vez");
    expect(texto).not.toContain("No tenemos esa talla");
    expect(lead.stage).toBe("esperando_detalle");
  });
});
