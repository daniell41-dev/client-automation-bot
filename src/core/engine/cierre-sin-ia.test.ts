/**
 * T-223: sin IA, una tienda con mensaje de cierre cierra a su manera. Antes el
 * motor ignoraba ese mensaje y seguía con modalidad, resumen y "¿confirma?",
 * que en esa tienda no aplican (el envío se cotiza por ciudad).
 */
import { describe, expect, it } from "vitest";
import { handleIncoming } from "@/core/handle";
import { motivoCierreDuena, pareceDatosDeCierre, textoCierreDuena } from "@/core/engine/cierre-tienda";
import { respond, type RespondResult } from "@/core/engine/responder";
import type { BusinessConfig, IncomingMessage, Lead } from "@/core/types";

const config: BusinessConfig = {
  slug: "jeans",
  name: "Jeans de prueba",
  currency: "COP",
  locale: "es-CO",
  services: [
    {
      id: "bermuda",
      name: "Bermuda baggy",
      referencia: "R0133",
      description: "Bermuda",
      price: 75000,
      modo: "pedido",
      variantes: { nombre: "Talla", opciones: ["8", "10"] },
    },
  ],
  messages: {
    welcome: "¡Hola! ¿Qué está buscando?",
    askName: "¿A nombre de quién va el pedido?",
    askDate: "¿Para cuándo?",
    askConfirm: "¿Confirma?",
    serviceInfo: "{{servicio}}: {{precio}}",
    captured: "Listo",
    fallback: "No le entendí",
  },
  followUps: [],
  pedidos: {
    enabled: true,
    pregunta: "¿Recoge o se lo enviamos?",
    opciones: ["Recoger", "Envío"],
    mensajeCierre: "Regálame tus datos para enviarte {producto}: nombre, teléfono, dirección y forma de pago 🚚",
  },
  notifyPhoneNumber: "573009990000",
};

const now = new Date("2026-12-09T18:00:00.000Z");
const msg = (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "jeans", from: "573001234567", text, timestamp: now.toISOString() });

function conversar(textos: string[]): RespondResult {
  let lead: Lead | null = null;
  let r: RespondResult | undefined;
  for (const t of textos) {
    r = respond(lead, msg(t), config, now);
    lead = r.lead;
  }
  return r!;
}

const HASTA_EL_CIERRE = ["Hola", "R0133", "Laura", "2", "10", "no, eso es todo"];
const DATOS = "Laura Gómez, 3001234567, Calle 5 # 10-20 Cúcuta, contraentrega";

describe("T-223: cierre de la tienda sin IA", () => {
  it("al terminar de elegir manda el mensaje de la dueña, no la modalidad ni el resumen", () => {
    const r = conversar(HASTA_EL_CIERRE);
    expect(r.messages[0].text).toBe("Regálame tus datos para enviarte 2 Bermuda baggy (talla 10): nombre, teléfono, dirección y forma de pago 🚚");
    expect(r.lead.stage).toBe("esperando_datos_cierre");
  });

  it("si contesta algo que no son los datos, se le recuerda qué mandar", () => {
    const r = conversar([...HASTA_EL_CIERRE, "ok ya te los paso"]);
    expect(r.messages[0].text).toContain("envíeme en un solo mensaje su nombre completo, teléfono");
    expect(r.cierreTienda).toBeUndefined();
    expect(r.lead.stage).toBe("esperando_datos_cierre");
  });

  it("con los datos, le agradece y pasa el texto tal cual para avisarle a la dueña", () => {
    const r = conversar([...HASTA_EL_CIERRE, DATOS]);
    expect(r.messages[0].text).toBe("¡Gracias! Ya le paso su pedido a la asesora para cotizar el envío y despacharlo 🙌");
    expect(r.cierreTienda).toEqual({ nombre: "Laura", texto: DATOS });
    expect(r.lead.stage).toBe("menu_enviado");
    expect(r.lead.items).toEqual([{ serviceId: "bermuda", cantidad: 2, variante: "10" }]);
  });

  it("pareceDatosDeCierre: un teléfono o varias palabras; un 'ok' no", () => {
    expect(pareceDatosDeCierre(DATOS)).toBe(true);
    expect(pareceDatosDeCierre("300 123 4567")).toBe(true);
    expect(pareceDatosDeCierre("ok")).toBe(false);
    expect(pareceDatosDeCierre("ya te los paso")).toBe(false);
  });

  it("el aviso a la dueña trae el pedido y los datos como los escribió", () => {
    const lead = { contact: "573001234567", items: [{ serviceId: "bermuda", cantidad: 2, variante: "10" }] };
    const texto = textoCierreDuena(config, lead, { nombre: "Laura", texto: DATOS });
    expect(texto).toContain(`Datos que mandó: «${DATOS}»`);
    expect(texto).toContain("Nombre: Laura");
    expect(texto).not.toContain("Forma de pago: —");
    expect(motivoCierreDuena(config, lead.items, { texto: DATOS })).toContain(`Datos: ${DATOS}`);
  });

  it("de punta a punta: la dueña recibe el aviso y el asistente se pausa con ese cliente", async () => {
    const leads: Lead[] = [];
    const repo = {
      async findByContact(b: string, c: string) { return leads.find((l) => l.businessSlug === b && l.contact === c) ?? null; },
      async getById(id: string) { return leads.find((l) => l.id === id) ?? null; },
      async save(l: Lead) { const i = leads.findIndex((x) => x.id === l.id); if (i >= 0) leads[i] = l; else leads.push(l); return l; },
      async list() { return leads; },
    };
    const enviados: unknown[] = [];
    const notifier = { async send(m: unknown) { enviados.push(m); } };
    for (const t of [...HASTA_EL_CIERRE, DATOS]) {
      await handleIncoming({ ...msg(t), businessSlug: "jeans" }, config, repo, now, undefined, undefined, undefined, notifier);
    }
    expect(enviados).toHaveLength(1);
    expect(JSON.stringify(enviados[0])).toContain("Datos que mandó");
    expect(leads[0].atencionHumanaDesde).toBe(now.toISOString());
  });
});
