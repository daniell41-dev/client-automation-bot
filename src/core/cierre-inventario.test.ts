/**
 * T-230: el cierre con el mensaje de la tienda reserva las unidades y deja el
 * pedido en el panel. Antes pasaba a la dueña sin tocar el inventario: las
 * ventas del asistente nunca descontaban nada y dos clientas podían cerrar la
 * misma última unidad.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { handleIncoming } from "@/core/handle";
import type { AgentResponse } from "@/core/ai/agent-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import { claveStock, filasDeStock } from "@/core/catalogo/stock-opcion";
import { JsonInventoryRepository } from "@/core/storage/adapters/inventory-json";
import { JsonPedidoRepository } from "@/core/storage/adapters/pedido-json";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import type { LeadRepository } from "@/core/storage/repository";
import type { BusinessConfig, IncomingMessage, Lead, Service } from "@/core/types";

class Leads implements LeadRepository {
  leads: Lead[] = [];
  async findByContact(slug: string, contact: string) {
    return this.leads.find((l) => l.businessSlug === slug && l.contact === contact) ?? null;
  }
  async getById(id: string) {
    return this.leads.find((l) => l.id === id) ?? null;
  }
  async save(lead: Lead) {
    const i = this.leads.findIndex((l) => l.id === lead.id);
    if (i >= 0) this.leads[i] = lead;
    else this.leads.push(lead);
    return lead;
  }
  async list() {
    return this.leads;
  }
}

const jean: Service = {
  id: "jean-r0001",
  name: "Jean Recto",
  description: "",
  price: 75000,
  modo: "pedido",
  referencia: "R0001",
  variantes: { nombre: "Talla", opciones: ["8", "12"] },
  stockPorOpcion: { "8": 1, "12": 1 },
  stock: 2,
};

const config: BusinessConfig = {
  slug: "jeans",
  name: "Jeans",
  currency: "COP",
  services: [jean],
  notifyPhoneNumber: "573009998877",
  messages: {
    welcome: "Hola",
    askName: "¿A nombre de quién?",
    askDate: "¿Fecha?",
    askConfirm: "¿Confirma?",
    serviceInfo: "{{servicio}} {{precio}}",
    captured: "Listo {{nombre}}",
    fallback: "No le entendí",
  },
  followUps: [],
  personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español", trato: "tu" } },
  pedidos: { enabled: true, pregunta: "¿Recoger o envío?", opciones: ["Recoger", "Envío"], mensajeCierre: "Bella, regálame tus datos para enviarte {producto}." },
};

const ia = (r: AgentResponse): ILLMProvider => ({
  async enhance(ctx) {
    return ctx.draftResponse;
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

const ANOTA: AgentResponse = {
  respuesta: "¡Listo! Te anoté 1 en talla 12.",
  acciones: [{ tipo: "guardar_cantidad", servicioId: "jean-r0001", cantidad: 1, variante: "12" }],
};
const DATOS: AgentResponse = {
  respuesta: "¡Gracias, Laura! Ya le paso tu pedido a la asesora.",
  acciones: [{ tipo: "datos_cierre", nombre: "Laura Gomez", telefono: "3001234567", direccion: "Calle 10 # 20-30", formaPago: "Contraentrega" }],
};

describe("T-230: el cierre de la tienda reserva las unidades", () => {
  let carpeta: string;
  let inventario: JsonInventoryRepository;
  let pedidos: JsonPedidoRepository;
  let leads: Leads;
  let sesiones: SessionMemoryRepository;
  let avisos: { to: string; text: string }[];
  const notifier = { send: async (m: { to: string; text: string }) => void avisos.push(m) };
  let minuto = 0;

  const enviar = (texto: string, r: AgentResponse) => {
    const ahora = new Date(Date.parse("2026-12-10T20:00:00.000Z") + ++minuto * 60_000);
    const msg: IncomingMessage = { channel: "mock", businessSlug: "jeans", from: "573000000001", text: texto, timestamp: ahora.toISOString() };
    return handleIncoming(msg, config, leads, ahora, ia(r), sesiones, undefined, notifier, inventario, "jeans", undefined, undefined, undefined, pedidos);
  };

  beforeEach(async () => {
    carpeta = await mkdtemp(join(tmpdir(), "cierre-"));
    inventario = new JsonInventoryRepository(join(carpeta, "inventario.json"));
    pedidos = new JsonPedidoRepository(join(carpeta, "pedidos.json"));
    for (const fila of filasDeStock(jean)) await inventario.setStock("jeans", fila.clave, fila.stock);
    leads = new Leads();
    sesiones = new SessionMemoryRepository();
    avisos = [];
  });
  afterEach(async () => {
    await rm(carpeta, { recursive: true, force: true });
  });

  it("descuenta la talla, deja el pedido en el panel y el aviso trae su número", async () => {
    await enviar("dame 1 en talla 12 de la R0001", ANOTA);
    await enviar("Laura Gomez, 3001234567, Calle 10 # 20-30, contraentrega", DATOS);

    const k12 = claveStock("jean-r0001", "12");
    const kTotal = claveStock("jean-r0001");
    expect(await inventario.getStock("jeans", [k12, kTotal])).toEqual({ [k12]: 0, [kTotal]: 1 });
    const lead = leads.leads[0];
    const pedido = await pedidos.abiertoDeLead(lead.id);
    expect(pedido).toMatchObject({ estado: "por_verificar", stockReservado: true });
    expect(pedido!.items).toEqual([expect.objectContaining({ serviceId: "jean-r0001", cantidad: 1, variante: "12" })]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0].text).toContain(`Pedido #${pedido!.numero}`);
    expect(lead.atencionHumanaDesde).toBeDefined();
    // El carrito ya es el pedido: un segundo cierre no reserva otra vez.
    expect(lead.items).toBeUndefined();
  });

  it("si la última unidad se vendió mientras tanto, no pasa el pedido: le dice al cliente qué se acabó", async () => {
    await enviar("dame 1 en talla 12 de la R0001", ANOTA);
    // Otra clienta cerró la misma talla entre un mensaje y otro.
    await inventario.setStock("jeans", claveStock("jean-r0001", "12"), 0);
    const { messages } = await enviar("Laura Gomez, 3001234567, Calle 10 # 20-30, contraentrega", DATOS);

    expect(messages[0].text).toContain("se nos acabó: Jean Recto (talla 12)");
    expect(messages[0].text).not.toContain("asesora");
    expect(avisos).toHaveLength(0);
    const lead = leads.leads[0];
    expect(lead.atencionHumanaDesde).toBeUndefined();
    expect(await pedidos.abiertoDeLead(lead.id)).toBeNull();
    expect(lead.stage).toBe("carrito_abierto");
  });
});
