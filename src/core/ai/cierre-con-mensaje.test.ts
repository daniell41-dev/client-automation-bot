/**
 * T-232: en una tienda con mensaje de cierre, los datos los pide SIEMPRE el
 * mensaje de la dueña y las formas de pago son las suyas. Ensayo de la demo:
 * la IA preguntó "¿A qué nombre te anotamos el pedido?", después la dirección
 * y el pago, y a "¿qué formas de pago hay?" contestó "Nequi, Daviplata".
 */
import { describe, expect, it } from "vitest";

import { runAgentTurn } from "@/core/ai/agent";
import { buildAgentSystemPrompt } from "@/core/ai/agent-prompt";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, ConversationTurn, IncomingMessage, Lead } from "@/core/types";

const MENSAJE =
  "Bella 😊, regálame los siguientes datos para enviarte {producto}. 📌 Nombre completo 📱 Teléfono 🏠 Dirección. ¿Qué forma de pago deseas? Contraentrega, anticipado, Addi o Sistecrédito.";

const config = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  services: [
    { id: "jp", name: "jean de prueba", description: "", price: 10, modo: "pedido", detalles: [{ nombre: "Talla", opciones: ["6", "8", "10"] }] },
  ],
  messages: { welcome: "Hola", askName: "¿Nombre?", askDate: "¿Fecha?", askConfirm: "¿Confirma?", serviceInfo: "x", captured: "x", fallback: "x" },
  followUps: [],
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español", trato: "tu" } },
  pedidos: { enabled: true, pregunta: "¿Recoger o envío?", opciones: ["Recoger", "Envío"], mensajeCierre: MENSAJE },
  pagos: { cuentas: [{ entidad: "Bancolombia", tipo: "ahorros", numero: "49760864306" }], requiereComprobante: true },
  ai: { enabled: true, knowledge: "Somos fabricantes de jeans." },
} as unknown as BusinessConfig;

const now = new Date("2026-12-10T22:00:00.000Z");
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
const conCarrito = (): Lead =>
  ({
    id: "l1",
    businessSlug: "jeans",
    contact: "573001112233",
    channel: "mock",
    state: "interesado",
    stage: "carrito_abierto",
    items: [{ serviceId: "jp", cantidad: 10, variante: "10" }],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }) as unknown as Lead;
const turno = (role: "user" | "assistant", text: string): ConversationTurn => ({ role, text, timestamp: now.toISOString() });

describe("T-232: los datos los pide el mensaje de la dueña", () => {
  it("la IA preguntó el nombre por su cuenta: se quita la pregunta y va el mensaje de la tienda", async () => {
    const r = await runAgentTurn(
      conCarrito(),
      msg("si"),
      config,
      ia({ respuesta: "¡Buenísimo! 🙌 Ya te agrego las 10 unidades en talla 10 del jean de prueba por $10 c/u 👖✨. ¿A qué nombre te anotamos el pedido? 😊", acciones: [] }),
      persona,
      [],
      now,
    );
    const texto = r!.messages[0].text;
    expect(texto).toContain("Ya te agrego las 10 unidades");
    expect(texto).not.toContain("¿A qué nombre");
    expect(texto).toContain("regálame los siguientes datos para enviarte 10 jean de prueba (talla 10).");
  });

  it("con los datos a medias (sin que haya salido el mensaje) también va el mensaje", async () => {
    const r = await runAgentTurn(
      conCarrito(),
      msg("Carlos Valero"),
      config,
      ia({
        respuesta: "¡Muchísimas gracias, Carlos Valero! 💕 Para continuar con tu compra, por favor regálame la dirección completa con ciudad para el envío 🚚✨",
        acciones: [{ tipo: "datos_cierre", nombre: "Carlos Valero" }],
      }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(
      "¡Muchísimas gracias, Carlos Valero!\n\nBella 😊, regálame los siguientes datos para enviarte 10 jean de prueba (talla 10). 📌 Nombre completo 📱 Teléfono 🏠 Dirección. ¿Qué forma de pago deseas? Contraentrega, anticipado, Addi o Sistecrédito.",
    );
  });

  it("si el mensaje ya salió, pedir el dato que falta sí vale (no se repite el mensaje)", async () => {
    const historial = [turno("user", "si eso es todo"), turno("assistant", `Listo.\n\n${MENSAJE.replace("{producto}", "10 jean de prueba (talla 10)")}`)];
    const r = await runAgentTurn(
      conCarrito(),
      msg("Carlos Valero, contraentrega"),
      config,
      ia({ respuesta: "¡Gracias, Carlos! ¿Me regalas la dirección con ciudad?", acciones: [{ tipo: "datos_cierre", nombre: "Carlos Valero", formaPago: "contraentrega" }] }),
      persona,
      historial,
      now,
    );
    expect(r!.messages[0].text).toBe("¡Gracias, Carlos! ¿Me regalas la dirección con ciudad?");
  });

  it("sin carrito, o con la talla sin elegir, no se manda el mensaje", async () => {
    const sinTalla = { ...conCarrito(), items: [{ serviceId: "jp", cantidad: 2 }] } as Lead;
    const r = await runAgentTurn(sinTalla, msg("quiero 2"), config, ia({ respuesta: "¿En qué talla y a qué nombre?", acciones: [] }), persona, [], now);
    expect(r!.messages[0].text).not.toContain("regálame los siguientes datos");
  });
});

describe("T-232: la IA no dice que pasó el pedido si faltan datos", () => {
  it("solo con el nombre, «ya le paso tu pedido a la asesora» no llega: va el mensaje de la tienda", async () => {
    const r = await runAgentTurn(
      conCarrito(),
      msg("Carlos Valero"),
      config,
      ia({
        respuesta: "¡Perfecto, Carlos! 💕 Ya le paso tu pedido a la asesora para cotizar el envío y despacharlo 👖✨ ¡Muchas gracias por tu compra! 🛍️",
        acciones: [{ tipo: "datos_cierre", nombre: "Carlos Valero" }],
      }),
      persona,
      [],
      now,
    );
    const texto = r!.messages[0].text;
    expect(texto).not.toContain("le paso tu pedido");
    expect(texto).not.toContain("gracias por tu compra");
    expect(texto).toContain("regálame los siguientes datos");
    expect(r!.cierreTienda).toBeUndefined();
  });

  it("con el mensaje ya enviado y datos a medias, se le recuerda qué mandar", async () => {
    const historial = [turno("assistant", MENSAJE.replace("{producto}", "10 jean de prueba (talla 10)"))];
    const r = await runAgentTurn(
      conCarrito(),
      msg("Carlos Valero"),
      config,
      ia({ respuesta: "¡Gracias, Carlos! Ya le paso tu pedido a la asesora 🙌", acciones: [{ tipo: "datos_cierre", nombre: "Carlos Valero" }] }),
      persona,
      historial,
      now,
    );
    expect(r!.messages[0].text).toContain("envíame en un solo mensaje tu nombre completo, teléfono, dirección de entrega y forma de pago");
  });
});

describe("T-232: las formas de pago son las de la tienda", () => {
  it("«Nequi, Daviplata» no llega: va el mensaje de la tienda con sus formas de pago", async () => {
    const r = await runAgentTurn(
      conCarrito(),
      msg("Que formas de pago hay ?"),
      config,
      ia({ respuesta: "¡Hola, Carlos! 😊 Manejamos transferencia o consignación bancaria (por Nequi, Daviplata o bancarias) 💳✨. ¿Cuál prefieres?", acciones: [] }),
      persona,
      [],
      now,
    );
    expect(r!.messages[0].text).toBe(MENSAJE.replace("{producto}", "10 jean de prueba (talla 10)"));
  });

  it("las formas de pago del mensaje de la tienda pasan tal cual", async () => {
    const historial = [turno("assistant", MENSAJE.replace("{producto}", "10 jean de prueba (talla 10)"))];
    const r = await runAgentTurn(
      conCarrito(),
      msg("Que formas de pago hay ?"),
      config,
      ia({ respuesta: "Puedes pagar contraentrega, anticipado, con Addi o con Sistecrédito 😊", acciones: [] }),
      persona,
      historial,
      now,
    );
    expect(r!.messages[0].text).toBe("Puedes pagar contraentrega, anticipado, con Addi o con Sistecrédito 😊");
  });

  it("la IA ve el mensaje de la tienda y que sus formas de pago son las únicas", async () => {
    let visto = "";
    const espia: ILLMProvider = {
      ...ia({ respuesta: "Hola", acciones: [] }),
      async runAgent(input) {
        visto = buildAgentSystemPrompt(input);
        return { respuesta: "Hola", acciones: [] };
      },
    };
    await runAgentTurn(null, msg("hola"), config, espia, persona, [], now);
    expect(visto).toContain(`El mensaje de la tienda dice: «${MENSAJE}»`);
    expect(visto).toContain("dile esas y ninguna otra");
  });
});
