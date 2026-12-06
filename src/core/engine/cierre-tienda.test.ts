/**
 * T-205: el cierre "a la manera de la tienda" (decisión de los socios: solo
 * aviso por WhatsApp a la dueña, sin pedido en el portal).
 */

import { describe, expect, it } from "vitest";

import { PREGUNTA_SEGUIR_CIERRE, RESPUESTA_CIERRE_RECIBIDO, preguntaQueFaltaPedido, runAgentTurn } from "@/core/ai/agent";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import { parseBusinessConfig } from "@/core/config-schema";
import { datosCompletos, mensajeDeCierre, motivoCierreDuena, textoCierreDuena } from "@/core/engine/cierre-tienda";
import type { BusinessConfig, IncomingMessage, Lead } from "@/core/types";

const MENSAJE =
  "Bella 😊, regálame los siguientes datos para enviarte {producto}. 📌 Nombre completo 📱 Teléfono 🏠 Dirección. ¿Qué forma de pago deseas? Contraentrega, anticipado, Addi o Sistecrédito.";

const config: BusinessConfig = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  services: [
    {
      id: "r0139",
      name: "Bermuda Baggy Azul Hielo",
      description: "",
      price: 75000,
      modo: "pedido",
      referencia: "R0139",
      variantes: { nombre: "Talla", opciones: ["10", "12"] },
    },
  ],
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
  followUps: [],
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español" } },
  pedidos: { enabled: true, pregunta: "¿Recoger o envío?", opciones: ["Recoger", "Envío a domicilio"], mensajeCierre: MENSAJE },
};

const now = new Date("2026-12-07T20:00:00.000Z");
const persona = { name: "Ana", tone: "cálida", language: "español" };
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

describe("T-205: piezas del cierre", () => {
  it("el mensaje de la dueña lleva lo elegido en lugar de {producto}", () => {
    const t = mensajeDeCierre(config, [{ serviceId: "r0139", cantidad: 1, variante: "12" }]);
    expect(t).toContain("para enviarte Bermuda Baggy Azul Hielo (talla 12).");
    expect(t).toContain("Sistecrédito");
  });

  it("datos completos: nombre, dirección y forma de pago (el teléfono es el del chat)", () => {
    expect(datosCompletos({ nombre: "Laura", direccion: "Calle 10", formaPago: "contraentrega" })).toBe(true);
    expect(datosCompletos({ nombre: "Laura", direccion: "Calle 10" })).toBe(false);
  });

  it("el aviso a la dueña trae producto, precio y los datos para despachar", () => {
    const t = textoCierreDuena(
      config,
      { contact: "573001112233", items: [{ serviceId: "r0139", cantidad: 1, variante: "12" }] },
      { nombre: "Laura Gómez", direccion: "Calle 10 # 20-30, Bucaramanga", formaPago: "Contraentrega" },
    );
    expect(t).toContain("1× Bermuda Baggy Azul Hielo (talla 12)");
    expect(t).toMatch(/75\.000/);
    expect(t).toContain("Nombre: Laura Gómez");
    expect(t).toContain("Teléfono: 573001112233");
    expect(t).toContain("Forma de pago: Contraentrega");
    expect(t).toContain("https://wa.me/573001112233");
  });

  it("T-215: el motivo de la plantilla trae producto, precio y datos de envío, en una línea", () => {
    const m = motivoCierreDuena(config, [{ serviceId: "r0139", cantidad: 1, variante: "12" }], {
      nombre: "Laura Gómez",
      telefono: "3001234567",
      direccion: "Calle 10 # 20-30, Bucaramanga",
      formaPago: "Contraentrega",
    });
    expect(m).toMatch(/^quiere comprar 1× Bermuda Baggy Azul Hielo \(talla 12\) — \$\s?75\.000 · Dirección: Calle 10 # 20-30, Bucaramanga · Pago: Contraentrega · Tel: 3001234567$/);
    expect(m).not.toContain("\n");
  });

  it("Zod acepta el mensaje de cierre y rechaza uno vacío", () => {
    expect(parseBusinessConfig(config)).not.toBeNull();
    expect(parseBusinessConfig({ ...config, pedidos: { ...config.pedidos!, mensajeCierre: "   " } })).toBeNull();
  });
});

describe("T-205: el flujo en el agente", () => {
  const conTalla = (): Lead => ({
    id: "l1",
    businessSlug: "jeans",
    contact: "573001112233",
    channel: "mock",
    state: "interesado",
    stage: "carrito_abierto",
    items: [{ serviceId: "r0139", cantidad: 1, variante: "12" }],
    serviceId: "r0139",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }) as unknown as Lead;

  it("«pedir_datos_cierre» suma el mensaje de la dueña a lo que dijo la IA, sin resumen ni «¿confirma?»", async () => {
    const r = await runAgentTurn(
      conTalla(),
      msg("me la llevo"),
      config,
      ia({ respuesta: "¡Listo! La bermuda azul hielo talla 12 queda en $75.000, más el envío según su ciudad.", acciones: [{ tipo: "pedir_datos_cierre" }] }),
      persona,
      [],
      now,
    );
    const texto = r!.messages[0].text;
    expect(texto).toContain("queda en $75.000");
    expect(texto).toContain("regálame los siguientes datos para enviarte Bermuda Baggy Azul Hielo (talla 12).");
    expect(texto).not.toContain("¿Confirma");
    expect(r!.lead.stage).not.toBe("esperando_confirmacion");
  });

  it("con los datos completos, el resultado trae el cierre para avisar a la dueña", async () => {
    const r = await runAgentTurn(
      conTalla(),
      msg("Laura Gomez\n3001234567\nCalle 10 # 20-30 Bucaramanga\nPago contra entrega"),
      config,
      ia({
        respuesta: "¡Gracias, Laura! Ya le paso su pedido a la asesora para cotizar el envío.",
        acciones: [
          { tipo: "datos_cierre", nombre: "Laura Gomez", telefono: "3001234567", direccion: "Calle 10 # 20-30 Bucaramanga", formaPago: "Contra entrega" },
        ],
      }),
      persona,
      [],
      now,
    );
    expect(r!.cierreTienda).toEqual({
      nombre: "Laura Gomez",
      telefono: "3001234567",
      direccion: "Calle 10 # 20-30 Bucaramanga",
      formaPago: "Contra entrega",
    });
    expect(r!.lead.name).toBe("Laura Gomez");
    expect(r!.lead.stage).not.toBe("esperando_aprobacion");
  });

  it("si falta la forma de pago, todavía no pasa a la dueña", async () => {
    const r = await runAgentTurn(
      conTalla(),
      msg("Laura Gomez, Calle 10 # 20-30"),
      config,
      ia({ respuesta: "¿Qué forma de pago prefiere?", acciones: [{ tipo: "datos_cierre", nombre: "Laura Gomez", direccion: "Calle 10 # 20-30" }] }),
      persona,
      [],
      now,
    );
    expect(r!.cierreTienda).toBeUndefined();
  });
});

describe("T-214: cuando el código habla por la IA en una tienda con cierre", () => {
  const conTalla = (): Lead =>
    ({
      id: "l1",
      businessSlug: "jeans",
      contact: "573001112233",
      channel: "mock",
      state: "interesado",
      stage: "carrito_abierto",
      items: [{ serviceId: "r0139", cantidad: 1, variante: "12" }],
      serviceId: "r0139",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }) as unknown as Lead;

  it("no pregunta «¿recoger o envío?» si se descarta la respuesta de la IA", async () => {
    // Un número de 10 cifras que el negocio no cargó: el filtro T-51 descarta el texto.
    const r = await runAgentTurn(
      conTalla(),
      msg("y la tela cual es"),
      config,
      ia({ respuesta: "Es rígida. Para separarla consigne al 3123456789.", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(PREGUNTA_SEGUIR_CIERRE);
    expect(r!.messages[0].text).not.toContain("¿Recoger o envío?");
  });

  it("con los datos de cierre completos, el cliente lee que su pedido pasó a la asesora", async () => {
    const r = await runAgentTurn(
      conTalla(),
      msg("Laura Gomez 3001234567 Calle 10 # 20-30 contraentrega"),
      config,
      ia({
        respuesta: "¡Gracias Laura! Su teléfono 3001234567 quedó anotado.",
        acciones: [{ tipo: "datos_cierre", nombre: "Laura Gomez", telefono: "3001234567", direccion: "Calle 10 # 20-30", formaPago: "contraentrega" }],
      }),
      persona,
      [],
      now,
    );
    // El filtro sigue descartando el número (T-98: no se relaja), pero el pedido pasa igual a la dueña.
    expect(r!.messages[0].text).toBe(RESPUESTA_CIERRE_RECIBIDO);
    expect(r!.cierreTienda?.nombre).toBe("Laura Gomez");
  });

  it("sin mensaje de cierre, lo que falta se sigue preguntando como siempre", () => {
    const sinCierre = { ...config, pedidos: { ...config.pedidos!, mensajeCierre: undefined } };
    expect(preguntaQueFaltaPedido(conTalla(), sinCierre)).toBe("¿Recoger o envío?");
    expect(preguntaQueFaltaPedido(conTalla(), config)).toBe(PREGUNTA_SEGUIR_CIERRE);
  });
});
