/**
 * T-165/T-166: el comprobante de un negocio que cobra en varias monedas. El
 * cliente vio el total en cada moneda y todas las cuentas, y pagó en la que
 * quiso: la moneda sale del comprobante. Se simula la lectura de la IA para
 * probar lo que hace el MOTOR (moneda del pedido, señales, aviso, lo pagado).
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
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";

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

/**
 * El pedido como lo deja T-166 al confirmar: en la moneda principal, porque
 * el cliente todavía no dijo en cuál paga (o en la que dijo, si la dijo).
 */
async function mandarComprobante(
  recibo: Omit<PaymentReceiptDescription, "legible">,
  opciones: { config?: BusinessConfig; monedaPago?: string; total?: number; moneda?: string; pagadoAntes?: number } = {},
) {
  const config = opciones.config ?? streaming;
  const lead = leadEsperandoPago(config, opciones.monedaPago);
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
  const total = opciones.total ?? 3850;
  const creado = await pedidos.crear({
    negocio: "neg-1",
    leadId: lead.id,
    contacto: lead.contact,
    cliente: "Carla",
    items: [{ serviceId: "netflix", nombre: "Netflix", cantidad: 1, precioUnitario: total }],
    total,
    moneda: opciones.moneda ?? config.currency,
    estado: "esperando_pago",
  });
  if (opciones.pagadoAntes) await pedidos.registrarPago(creado.id, opciones.pagadoAntes);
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

describe("T-166: la moneda del pago sale del comprobante", () => {
  it("pagó por Zelle en dólares: el pedido pasa a dólares, sin alarmas, y queda registrado lo pagado", async () => {
    const { r, db, aviso, botones } = await mandarComprobante({ banco: "Zelle", monto: 10, moneda: "USD" });

    expect(r.messages[0].text).toContain("Recibí su comprobante");
    expect(db.pedidos[0].moneda).toBe("USD");
    expect(Number(db.pedidos[0].total)).toBe(10);
    expect((db.pedidos[0].items as { precioUnitario: number }[])[0].precioUnitario).toBe(10);
    expect(aviso).toContain("Comprobante: Zelle ref R1 US$ 10");
    expect(aviso).toContain("Total: US$ 10");
    expect(aviso).not.toContain("⚠️");
    expect(db.pedidos[0].monto_pagado).toBe(10);
    expect(botones).toHaveLength(2);
  });

  it("pagó por Binance en USDT: el pedido queda en USDT", async () => {
    const { aviso, db } = await mandarComprobante({ banco: "Binance", monto: 10, moneda: "USDT" });

    expect(db.pedidos[0].moneda).toBe("USDT");
    expect(aviso).toContain("10 USDT");
    expect(aviso).not.toContain("⚠️");
  });

  it("pagó por Pago Móvil en bolívares: el pedido sigue en bolívares", async () => {
    const { aviso, db } = await mandarComprobante({ banco: "Pago Móvil", monto: 3850, moneda: "VES" });

    expect(db.pedidos[0].moneda).toBe("VES");
    expect(aviso).toContain("Bs. 3.850");
    expect(aviso).not.toContain("⚠️");
    expect(db.pedidos[0].monto_pagado).toBe(3850);
  });

  it("si la IA no leyó la moneda, se guía por el monto: 10 es el total en dólares", async () => {
    const { db, aviso } = await mandarComprobante({ banco: "Zelle", monto: 10 });

    expect(db.pedidos[0].moneda).toBe("USD");
    expect(aviso).not.toContain("⚠️");
  });

  it("aunque el cliente hubiera dicho «dólares», manda el comprobante: pagó Bs. 3.850 y el pedido queda en bolívares", async () => {
    const { db, aviso } = await mandarComprobante(
      { banco: "Pago Móvil", monto: 3850, moneda: "VES" },
      { monedaPago: "USD", total: 10, moneda: "USD" },
    );

    expect(db.pedidos[0].moneda).toBe("VES");
    expect(Number(db.pedidos[0].total)).toBe(3850);
    expect(aviso).not.toContain("⚠️");
  });

  it("pagó en una moneda que el negocio no acepta: la dueña ve la moneda distinta y no se cuenta como pago", async () => {
    const { aviso, db } = await mandarComprobante({ banco: "Nequi", monto: 50000, moneda: "COP" });

    expect(aviso).toContain("⚠️ El comprobante está en $ 50.000 y el pedido es en Bs. 3.850");
    expect(db.pedidos[0].moneda).toBe("VES");
    expect(db.pedidos[0].monto_pagado ?? null).toBeNull();
  });

  it("pagó de menos en dólares: la señal y el resto van en dólares con centavos", async () => {
    const { aviso, db } = await mandarComprobante({ banco: "Zelle", monto: 9.5, moneda: "USD" });

    expect(db.pedidos[0].moneda).toBe("USD");
    expect(aviso).toContain("⚠️ El comprobante dice US$ 9,50, el pedido es US$ 10.");
    expect(aviso).toContain("Faltan US$ 0,50");
    expect(db.pedidos[0].monto_pagado).toBe(9.5);
  });

  it("con un pago ya registrado, la moneda queda fija: el resto en bolívares de un pedido en dólares es «moneda distinta»", async () => {
    const { aviso, db } = await mandarComprobante(
      { banco: "Pago Móvil", monto: 1925, moneda: "VES" },
      { total: 10, moneda: "USD", pagadoAntes: 5 },
    );

    expect(db.pedidos[0].moneda).toBe("USD");
    expect(aviso).toContain("⚠️ El comprobante está en Bs. 1.925 y faltaban US$ 5");
    expect(db.pedidos[0].monto_pagado).toBe(5);
  });

  it("un negocio de una sola moneda no compara monedas: un Nequi leído como «USD» no dispara alarma", async () => {
    const tienda = {
      ...streaming,
      currency: "COP",
      monedasExtra: undefined,
      services: [{ ...streaming.services[0], price: 45000, preciosMoneda: undefined }],
    } as BusinessConfig;
    const { aviso, db } = await mandarComprobante({ banco: "Nequi", monto: 45000, moneda: "USD" }, { config: tienda, total: 45000 });

    expect(aviso).not.toContain("⚠️");
    expect(db.pedidos[0].moneda).toBe("COP");
    expect(db.pedidos[0].monto_pagado).toBe(45000);
  });
});

describe("T-175: el aviso a la dueña escribe los pesos con «COP»", () => {
  it("pagó $ 1 por Nequi en un negocio en bolívares: la dueña ve «$ 1 COP», no un «$ 1» que parece dólar", async () => {
    const conPesos = {
      ...streaming,
      monedasExtra: ["USD", "USDT", "COP"],
      services: [{ ...streaming.services[0], preciosMoneda: { USD: 10, USDT: 10, COP: 1 } }],
    } as unknown as BusinessConfig;
    const { aviso, db } = await mandarComprobante({ banco: "Nequi", monto: 1, moneda: "COP" }, { config: conPesos });

    expect(db.pedidos[0].moneda).toBe("COP");
    expect(aviso).toContain("Comprobante: Nequi ref R1 $ 1 COP");
    expect(aviso).toContain("Total: $ 1 COP");
    expect(aviso).not.toContain("⚠️");
  });
});

describe("T-166: al confirmar, todas las cuentas agrupadas por moneda", () => {
  const conCuentas = {
    ...streaming,
    personas: { whatsapp: { name: "Ana", tone: "cálida", language: "español de Venezuela" } },
    pagos: {
      requiereComprobante: true,
      cuentas: [
        { entidad: "Banesco", tipo: "corriente", numero: "0134 0000 88888 9991234", titular: "Ana Pérez" },
        { entidad: "Zelle", tipo: "billetera", numero: "zelle@ejemplo.com", moneda: "USD" },
        { entidad: "Binance", tipo: "billetera", numero: "pagos@ejemplo.com", moneda: "USDT" },
      ],
    },
  } as unknown as BusinessConfig;

  async function confirmar(monedaPago?: string) {
    const lead = { ...leadEsperandoPago(conCuentas, monedaPago), stage: "esperando_confirmacion" as const };
    const repo = new Repo([lead]);
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const ia: ILLMProvider = {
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
        return { respuesta: "¡Listo!", acciones: [] };
      },
    };
    const si: IncomingMessage = { channel: "mock", businessSlug: conCuentas.slug, from: lead.contact, text: "sí", timestamp: ahora.toISOString() };
    const r = await handleIncoming(
      si, conCuentas, repo, ahora, ia, new SessionMemoryRepository(), undefined, undefined, undefined, "neg-1",
      undefined, undefined, undefined, pedidos,
    );
    return { texto: sinNbsp(r.messages.map((m) => m.text).join("\n\n")), db };
  }

  it("el cliente ve el total en cada moneda y debajo las cuentas de cada una; el pedido nace en la principal", async () => {
    const { texto, db } = await confirmar();

    expect(texto).toContain("Total:\n• Bolívares: Bs. 3.850\n• Dólares: US$ 10\n• USDT: 10 USDT");
    expect(texto).toContain("pague como le quede mejor");
    expect(texto).toContain("*En bolívares: Bs. 3.850*");
    expect(texto).toContain("*En dólares: US$ 10*");
    expect(texto).toContain("*En USDT: 10 USDT*");
    expect(texto.indexOf("Banesco")).toBeLessThan(texto.indexOf("Zelle"));
    expect(texto.indexOf("Zelle")).toBeLessThan(texto.indexOf("Binance"));
    expect(db.pedidos[0].moneda).toBe("VES");
  });

  it("si el cliente dijo en qué moneda paga, solo esa: total y cuentas", async () => {
    const { texto, db } = await confirmar("USDT");

    expect(texto).toContain("Total: 10 USDT");
    expect(texto).toContain("Binance");
    expect(texto).not.toContain("Banesco");
    expect(db.pedidos[0].moneda).toBe("USDT");
  });
});
