/**
 * T-165: el comprobante de un negocio que cobra en varias monedas. El
 * cliente ya eligió la moneda (T-164) y manda la foto del pago: se simula
 * la lectura de la IA para probar lo que hace el MOTOR con el monto y la
 * moneda que leyó (señales, aviso a la dueña, lo pagado).
 */
import { describe, expect, it } from "vitest";
import { handleIncoming } from "@/core/handle";
import type { PaymentReceiptDescription } from "@/core/ai/payment-receipt-schema";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, IncomingMessage, Lead, OutgoingMessage } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import { SupabasePedidoRepository } from "@/core/storage/adapters/supabase/pedidos";
import { SupabaseComprobanteRepository } from "@/core/storage/adapters/supabase/comprobantes";
import { makeFakeSupabaseDb } from "@/core/storage/adapters/supabase/fake-supabase";

const ahora = new Date("2026-11-28T15:00:00.000Z");

const streaming = {
  slug: "streaming",
  name: "Streaming VE",
  currency: "VES",
  monedasExtra: ["USD", "USDT"],
  notifyPhoneNumber: "584125559999",
  catalogo: { modoPorDefecto: "pedido" },
  pagos: { requiereComprobante: true },
  services: [
    { id: "netflix", name: "Netflix", description: "Perfil", price: 3850, modo: "pedido", preciosMoneda: { USD: 10, USDT: 10 } },
  ],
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
} as unknown as BusinessConfig;

class Repo implements LeadRepository {
  constructor(public leads: Lead[]) {}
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

const leadEsperandoPago = (config: BusinessConfig, monedaPago?: string): Lead => ({
  id: "l1",
  businessSlug: config.slug,
  channel: "mock",
  contact: "584125550101",
  name: "Carla",
  items: [{ serviceId: "netflix", cantidad: 1 }],
  serviceId: "netflix",
  state: "interesado",
  stage: "esperando_aprobacion",
  createdAt: ahora.toISOString(),
  updatedAt: ahora.toISOString(),
  lastInboundAt: ahora.toISOString(),
  followUpsSent: [],
  ...(monedaPago && { monedaPago }),
});

const leeLaIA = (recibo: Omit<PaymentReceiptDescription, "legible">): ILLMProvider => ({
  supportsVision: true,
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
    return null;
  },
  async describePaymentReceipt() {
    return { referencia: "R1", ...recibo, legible: "completo" as const };
  },
});

const sinNbsp = (t: string | undefined) => (t ?? "").replace(/ /g, " ");

/** Pedido registrado en la moneda que eligió el cliente (como lo deja T-164) y la foto del pago. */
async function mandarComprobante(
  recibo: Omit<PaymentReceiptDescription, "legible">,
  opciones: { config?: BusinessConfig; monedaPago?: string; total?: number; moneda?: string } = {},
) {
  const config = opciones.config ?? streaming;
  const monedaPago = "monedaPago" in opciones ? opciones.monedaPago : "USD";
  const lead = leadEsperandoPago(config, monedaPago);
  const repo = new Repo([lead]);
  const db = makeFakeSupabaseDb();
  const pedidos = new SupabasePedidoRepository(db);
  const comprobantes = new SupabaseComprobanteRepository(db);
  const enviados: OutgoingMessage[] = [];
  const notifier = {
    async send(m: OutgoingMessage) {
      enviados.push(m);
    },
  };
  await pedidos.crear({
    negocio: "neg-1",
    leadId: lead.id,
    contacto: lead.contact,
    cliente: "Carla",
    items: [{ serviceId: "netflix", nombre: "Netflix", cantidad: 1, precioUnitario: opciones.total ?? 10 }],
    total: opciones.total ?? 10,
    moneda: opciones.moneda ?? monedaPago ?? config.currency,
    estado: "esperando_pago",
  });
  const foto: IncomingMessage = {
    channel: "mock",
    businessSlug: config.slug,
    from: lead.contact,
    text: "",
    timestamp: ahora.toISOString(),
    image: { mediaId: "m-1", mimeType: "image/jpeg" },
  };
  const r = await handleIncoming(
    foto, config, repo, ahora, leeLaIA(recibo), undefined, undefined, notifier, undefined, "neg-1",
    async () => ({ base64: "eA==", mimeType: "image/jpeg" }), comprobantes, undefined, pedidos,
  );
  return { r, db, aviso: sinNbsp(enviados.at(-1)?.text), botones: enviados.at(-1)?.botones };
}

describe("T-165: comprobante en la moneda que eligió el cliente", () => {
  it("pagó en dólares lo que decía el pedido: sin alarmas, el aviso muestra US$ y queda registrado lo pagado", async () => {
    const { r, db, aviso, botones } = await mandarComprobante({ banco: "Zelle", monto: 10, moneda: "USD" });

    expect(r.messages[0].text).toContain("Recibí su comprobante");
    expect(aviso).toContain("Comprobante: Zelle ref R1 US$ 10");
    expect(aviso).not.toContain("⚠️");
    expect(db.pedidos[0].monto_pagado).toBe(10);
    expect(botones).toHaveLength(2);
  });

  it("un pago de Binance en USDT sirve para un pedido en dólares", async () => {
    const { aviso, db } = await mandarComprobante({ banco: "Binance", monto: 10, moneda: "USDT" });

    expect(aviso).toContain("10 USDT");
    expect(aviso).not.toContain("⚠️");
    expect(db.pedidos[0].monto_pagado).toBe(10);
  });

  it("eligió dólares pero mandó un Pago Móvil en bolívares: la dueña ve la moneda distinta y no se cuenta como pago", async () => {
    const { aviso, db, botones } = await mandarComprobante({ banco: "Pago Móvil", monto: 3850, moneda: "VES" });

    expect(aviso).toContain("Comprobante: Pago Móvil ref R1 Bs. 3.850");
    expect(aviso).toContain("⚠️ El comprobante está en Bs. 3.850 y el pedido es en US$ 10");
    expect(aviso).not.toContain("El comprobante dice");
    // 3.850 no son dólares: sumarlos haría creer que pagó de más.
    expect(db.pedidos[0].monto_pagado ?? null).toBeNull();
    expect(botones).toHaveLength(2);
  });

  it("pagó de menos en dólares: la señal y el resto van en dólares con centavos", async () => {
    const { aviso, db } = await mandarComprobante({ banco: "Zelle", monto: 9.5, moneda: "USD" });

    expect(aviso).toContain("⚠️ El comprobante dice US$ 9,50, el pedido es US$ 10.");
    expect(aviso).toContain("Faltan US$ 0,50");
    expect(db.pedidos[0].monto_pagado).toBe(9.5);
  });

  it("un negocio de una sola moneda no compara monedas: un Nequi leído como «USD» no dispara alarma", async () => {
    const tienda = {
      ...streaming,
      currency: "COP",
      monedasExtra: undefined,
      services: [{ ...streaming.services[0], price: 45000, preciosMoneda: undefined }],
    } as BusinessConfig;
    const { aviso, db } = await mandarComprobante(
      { banco: "Nequi", monto: 45000, moneda: "USD" },
      { config: tienda, monedaPago: undefined, total: 45000 },
    );

    expect(aviso).not.toContain("⚠️");
    expect(db.pedidos[0].monto_pagado).toBe(45000);
  });
});
