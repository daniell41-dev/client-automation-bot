import { describe, expect, it } from "vitest";
import { FALLBACK_AUDIO, handleIncoming, handleOwnerApproval, handleWompiWebhookEvent } from "@/core/handle";
import type { PaymentGateway, PaymentLinkRequest } from "@/core/payments/gateway";
import type { BusinessConfig, DiaAtencion, IncomingMessage, Lead, OutgoingMessage } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import type { InventoryRepository, StockItem, StockResult } from "@/core/storage/inventory-repository";
import type {
  Comprobante,
  ComprobanteRepository,
  NuevoComprobante,
} from "@/core/storage/comprobante-repository";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import type { AgentResponse } from "@/core/ai/agent-schema";
import { makeFakeCalendar } from "@/core/storage/adapters/google/fake-calendar";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import { SupabasePedidoRepository } from "@/core/storage/adapters/supabase/pedidos";
import { makeFakeSupabaseDb } from "@/core/storage/adapters/supabase/fake-supabase";

/** Inventario en memoria para tests: mismo algoritmo (validar todo, después descontar todo). */
class InMemoryInventory implements InventoryRepository {
  stock = new Map<string, number>();
  alertadoEn = new Map<string, string>();
  private key(negocio: string, serviceId: string): string {
    return `${negocio}|${serviceId}`;
  }
  async setStock(negocio: string, serviceId: string, stock: number): Promise<void> {
    this.stock.set(this.key(negocio, serviceId), stock);
  }
  async setStockMany(negocio: string, filas: { clave: string; stock: number }[]): Promise<void> {
    for (const f of filas) this.stock.set(this.key(negocio, f.clave), f.stock);
  }
  async getStock(negocio: string, serviceIds: string[]): Promise<Record<string, number>> {
    return Object.fromEntries(serviceIds.flatMap((id) => (this.stock.has(this.key(negocio, id)) ? [[id, this.stock.get(this.key(negocio, id))!]] : [])));
  }
  async incrementCart(negocio: string, items: StockItem[]): Promise<void> {
    for (const item of items) {
      const key = this.key(negocio, item.serviceId);
      const actual = this.stock.get(key);
      if (actual !== undefined) this.stock.set(key, actual + item.cantidad);
    }
  }
  async decrementCart(negocio: string, items: StockItem[]): Promise<StockResult> {
    const faltantes: string[] = [];
    for (const item of items) {
      const disponible = this.stock.get(this.key(negocio, item.serviceId));
      if (disponible !== undefined && disponible < item.cantidad) faltantes.push(item.serviceId);
    }
    if (faltantes.length > 0) return { ok: false, faltantes };
    const restante: { serviceId: string; stock: number }[] = [];
    for (const item of items) {
      const key = this.key(negocio, item.serviceId);
      const disponible = this.stock.get(key);
      if (disponible !== undefined) {
        const nuevo = disponible - item.cantidad;
        this.stock.set(key, nuevo);
        restante.push({ serviceId: item.serviceId, stock: nuevo });
      }
    }
    return { ok: true, restante };
  }
  async markLowStockAlert(negocio: string, serviceId: string): Promise<boolean> {
    const key = this.key(negocio, serviceId);
    const hoy = new Date().toISOString().slice(0, 10);
    if (this.alertadoEn.get(key) === hoy) return false;
    this.alertadoEn.set(key, hoy);
    return true;
  }
}

/** Repositorio en memoria para el test (implementa el contrato). */
class InMemoryRepo implements LeadRepository {
  leads: Lead[] = [];
  async findByContact(businessSlug: string, contact: string) {
    return (
      this.leads.find(
        (l) => l.businessSlug === businessSlug && l.contact === contact,
      ) ?? null
    );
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

const config: BusinessConfig = {
  slug: "estetica-bella",
  name: "Estética Bella",
  currency: "COP",
  services: [
    {
      id: "limpieza-facial",
      name: "Limpieza facial",
      description: "x",
      price: 120000,
      durationMinutes: 60,
      keywords: ["facial", "limpieza"],
    },
  ],
  messages: {
    welcome: "¿Qué servicio?",
    askName: "¿Nombre?",
    askDate: "¿Fecha?",
    askConfirm: "¿Confirmas {{servicio}} para {{fecha}}?",
    serviceInfo: "{{servicio}} {{precio}}",
    captured: "Listo {{nombre}}",
    fallback: "no entendí",
  },
  followUps: [],
};

/**
 * `timestamp` por defecto es "ahora mismo" (igual que en producción, donde el
 * mensaje entrante llega y se procesa prácticamente en el mismo instante) —
 * no un valor fijo: desde que `handleIncoming` compara `lastInboundAt` contra
 * `now` (T-20, inactividad de 24h), un timestamp viejo fijo dispararía un
 * reseteo por "inactividad" falso en cualquier test que no pase su propio
 * `now`. Los tests que SÍ quieren simular una fecha puntual (p. ej. para
 * `extractDateTime`) pasan `now` explícito a `handleIncoming`, no acá.
 */
function msg(text: string): IncomingMessage {
  return {
    channel: "mock",
    businessSlug: "estetica-bella",
    from: "57300000000",
    text,
    timestamp: new Date().toISOString(),
  };
}

describe("handleIncoming", () => {
  it("crea un lead nuevo y devuelve respuestas", async () => {
    const repo = new InMemoryRepo();
    const { messages: out } = await handleIncoming(msg("limpieza facial"), config, repo);
    expect(out.length).toBeGreaterThan(0);
    expect(repo.leads).toHaveLength(1);
    expect(repo.leads[0].serviceId).toBe("limpieza-facial");
  });

  it("reutiliza el lead existente en el siguiente mensaje", async () => {
    const repo = new InMemoryRepo();
    await handleIncoming(msg("limpieza facial"), config, repo); // → pide nombre
    await handleIncoming(msg("Laura"), config, repo); // → guarda nombre
    expect(repo.leads).toHaveLength(1);
    expect(repo.leads[0].name).toBe("Laura");
  });
});

/**
 * LLM falso: enhance devuelve el borrador; extractDateTime e interpret son
 * configurables (por defecto interpret devuelve null: sin red de seguridad).
 */
function fakeLLM(
  extracted: string | null = "2026-06-30T15:00:00-05:00",
  interpreted: string | null = null,
): ILLMProvider {
  return {
    async enhance(ctx) {
      return ctx.draftResponse;
    },
    async extractDateTime() {
      return extracted;
    },
    async interpret() {
      return interpreted;
    },
    async runAgent() {
      return null; // los tests de handle.test.ts usan el motor determinista
    },
  };
}

/** Lleva un lead nuevo hasta justo ANTES de confirmar (stage esperando_confirmacion). */
async function driveUntilConfirm(
  repo: LeadRepository,
  llm: ILLMProvider | undefined,
  calendar: Parameters<typeof handleIncoming>[6],
): Promise<void> {
  await handleIncoming(msg("limpieza facial"), config, repo, new Date(), llm, undefined, calendar);
  await handleIncoming(msg("Laura"), config, repo, new Date(), llm, undefined, calendar);
  await handleIncoming(msg("mañana a las 3"), config, repo, new Date(), llm, undefined, calendar);
}

describe("handleIncoming — agendar en calendario al confirmar", () => {
  it("crea un evento al confirmar la cita", async () => {
    const repo = new InMemoryRepo();
    const cal = makeFakeCalendar();
    await driveUntilConfirm(repo, fakeLLM(), cal);

    await handleIncoming(msg("sí"), config, repo, new Date(), fakeLLM(), undefined, cal);

    expect(cal.events).toHaveLength(1);
    expect(cal.events[0].summary).toBe("Limpieza facial - Laura");
    expect(cal.events[0].startISO).toBe("2026-06-30T15:00:00-05:00");
  });

  it("NO crea evento antes de la confirmación", async () => {
    const repo = new InMemoryRepo();
    const cal = makeFakeCalendar();
    await driveUntilConfirm(repo, fakeLLM(), cal);
    expect(cal.events).toHaveLength(0);
  });

  it("NO crea un segundo evento si el cliente escribe después de confirmar", async () => {
    const repo = new InMemoryRepo();
    const cal = makeFakeCalendar();
    await driveUntilConfirm(repo, fakeLLM(), cal);
    await handleIncoming(msg("sí"), config, repo, new Date(), fakeLLM(), undefined, cal);

    await handleIncoming(msg("gracias!"), config, repo, new Date(), fakeLLM(), undefined, cal);

    expect(cal.events).toHaveLength(1);
  });

  it("un saludo después de confirmar tampoco crea un segundo evento (T-20: bug de 'datos_completos')", async () => {
    // Antes del fix, "Hola" caía en el saludo genérico del motor determinista,
    // bajaba el stage a "menu_enviado" y — si el cliente volvía a confirmar —
    // se disparaba un segundo evento con una fecha vieja. Fechas explícitas
    // (no `driveUntilConfirm`/`new Date()`) para que quede claro que el
    // "Hola" llega el MISMO día de la cita — no se confunde con el cierre
    // automático por cita cumplida del PR 4.
    const repo = new InMemoryRepo();
    const cal = makeFakeCalendar();
    const now = new Date("2026-06-29T10:00:00-05:00"); // un día antes de la cita
    await handleIncoming(msg("limpieza facial"), config, repo, now, fakeLLM(), undefined, cal);
    await handleIncoming(msg("Laura"), config, repo, now, fakeLLM(), undefined, cal);
    await handleIncoming(msg("mañana a las 3"), config, repo, now, fakeLLM(), undefined, cal);
    await handleIncoming(msg("sí"), config, repo, now, fakeLLM(), undefined, cal);
    expect(repo.leads[0].stage).toBe("datos_completos");

    // "Hola" llega el mismo día de la cita (2026-06-30), un rato después.
    await handleIncoming(
      msg("Hola"), config, repo, new Date("2026-06-30T16:00:00-05:00"), fakeLLM(), undefined, cal,
    );

    expect(repo.leads[0].stage).toBe("datos_completos"); // no retrocedió
    expect(cal.events).toHaveLength(1);
  });

  it("si la fecha es ambigua (null) no agenda, deja nota y NO rompe el flujo", async () => {
    const repo = new InMemoryRepo();
    const cal = makeFakeCalendar();
    await driveUntilConfirm(repo, fakeLLM(null), cal);

    const { messages: replies } = await handleIncoming(
      msg("sí"), config, repo, new Date(), fakeLLM(null), undefined, cal,
    );

    expect(cal.events).toHaveLength(0);
    expect(replies.length).toBeGreaterThan(0); // el cliente igual recibe respuesta
    expect(repo.leads[0].notes).toMatch(/manualmente/i);
    expect(repo.leads[0].stage).toBe("datos_completos");
  });

  it("no toca el calendario si no se inyecta cliente de calendar", async () => {
    const repo = new InMemoryRepo();
    await driveUntilConfirm(repo, fakeLLM(), undefined);
    const { messages: replies } = await handleIncoming(
      msg("sí"), config, repo, new Date(), fakeLLM(), undefined, undefined,
    );
    expect(replies.length).toBeGreaterThan(0);
    expect(repo.leads[0].stage).toBe("datos_completos");
  });
});

describe("handleIncoming — confirmedAt (T-20)", () => {
  it("setea confirmedAt al confirmar, incluso sin calendar", async () => {
    const repo = new InMemoryRepo();
    const now = new Date("2026-06-25T12:00:00.000Z");
    await driveUntilConfirm(repo, fakeLLM(), undefined);
    await handleIncoming(msg("sí"), config, repo, now, fakeLLM(), undefined, undefined);

    expect(repo.leads[0].confirmedAt).toBe(now.toISOString());
  });

  it("setea confirmedAt al confirmar incluso SIN ninguna IA (negocio 100% guiado)", async () => {
    const repo = new InMemoryRepo();
    const now = new Date("2026-06-25T12:00:00.000Z");
    // Sin llm: driveUntilConfirm con undefined corre el motor determinista puro.
    await handleIncoming(msg("limpieza facial"), config, repo, now);
    await handleIncoming(msg("Laura"), config, repo, now);
    await handleIncoming(msg("mañana a las 3"), config, repo, now);
    await handleIncoming(msg("sí"), config, repo, now);

    expect(repo.leads[0].stage).toBe("datos_completos");
    expect(repo.leads[0].confirmedAt).toBe(now.toISOString());
    // Sin IA no hay forma de resolver una fecha exacta.
    expect(repo.leads[0].appointmentAt).toBeUndefined();
  });
});

/** Notifier falso: registra los mensajes enviados. */
function fakeNotifier(): { sent: OutgoingMessage[]; send: (m: OutgoingMessage) => Promise<void> } {
  const sent: OutgoingMessage[] = [];
  return {
    sent,
    async send(m) {
      sent.push(m);
    },
  };
}

const configConNotify: BusinessConfig = {
  ...config,
  notifyPhoneNumber: "573009998888",
};

describe("handleIncoming — avisa a la dueña por WhatsApp al confirmar", () => {
  it("le envía un mensaje al notifyPhoneNumber cuando se confirma", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming(msg("limpieza facial"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("mañana a las 3"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    await handleIncoming(msg("sí"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].to).toBe("573009998888");
    expect(notifier.sent[0].text).toContain("Laura");
    expect(notifier.sent[0].text).toContain("Limpieza facial");
  });

  it("NO avisa si el negocio no configuró notifyPhoneNumber", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming(msg("limpieza facial"), config, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), config, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("mañana a las 3"), config, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("sí"), config, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    expect(notifier.sent).toHaveLength(0);
  });

  it("NO avisa una segunda vez si el cliente escribe después de confirmar", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming(msg("limpieza facial"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("mañana a las 3"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("sí"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    await handleIncoming(msg("gracias!"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    expect(notifier.sent).toHaveLength(1);
  });

  it("no rompe la conversación si el envío de la notificación falla", async () => {
    const repo = new InMemoryRepo();
    const failingNotifier = {
      async send(): Promise<void> {
        throw new Error("network down");
      },
    };
    await handleIncoming(msg("limpieza facial"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, failingNotifier);
    await handleIncoming(msg("Laura"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, failingNotifier);
    await handleIncoming(msg("mañana a las 3"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, failingNotifier);

    const { messages: replies } = await handleIncoming(msg("sí"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, failingNotifier);

    expect(replies.length).toBeGreaterThan(0);
    expect(repo.leads[0].stage).toBe("datos_completos");
  });
});

const tiendaConNotify: BusinessConfig = {
  ...config,
  slug: "tienda",
  name: "Tienda Test",
  notifyPhoneNumber: "573009998888",
  catalogo: { modoPorDefecto: "pedido", etiqueta: { singular: "Producto", plural: "Productos" } },
  services: [
    { id: "harina", name: "Harina 1 Kg", description: "Harina pan", price: 5000, keywords: ["harina"] },
    { id: "aceite", name: "Aceite 1 Lt", description: "Aceite vegetal", price: 12000, keywords: ["aceite"] },
  ],
};

describe("handleIncoming — avisa a la dueña con el carrito completo (T-21)", () => {
  it("resume el pedido (varios productos + total) al pedir aprobación, en vez de 'Servicio: <uno>'", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("aceite"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("1"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);

    await handleIncoming(msg("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].text).toContain("2x Harina 1 Kg");
    expect(notifier.sent[0].text).toContain("1x Aceite 1 Lt");
    expect(notifier.sent[0].text).toContain("Total");
    expect(notifier.sent[0].text).not.toContain("Servicio:");
    expect(notifier.sent[0].text).not.toContain("Fecha/hora:");
    // T-21/PR5: todavía NO está confirmado — recién lo está cuando la dueña responda.
    expect(notifier.sent[0].text).toContain("esperando su aprobación");
    expect(notifier.sent[0].text).toContain("SÍ");

    expect(repo.leads[0].state).toBe("interesado");
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
  });
});

/**
 * T-25: el aviso de aprobación lo inicia el bot, así que fuera de la ventana
 * de 24h WhatsApp solo acepta plantillas. `notifyOwner` manda los datos para
 * rellenarla; que se use o no lo decide el canal (`channels/whatsapp/send.ts`).
 */
describe("handleIncoming — datos de plantilla en el aviso a la dueña (T-25)", () => {
  it("al pedir aprobación manda negocio, cliente y resumen del pedido", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);

    await handleIncoming(msg("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);

    const params = notifier.sent[0].plantillaParams;
    expect(params).toBeDefined();
    expect(params).toHaveLength(3);
    expect(params![0]).toBe(tiendaConNotify.name);
    expect(params![1]).toBe("Laura");
    expect(params![2]).toContain("2x Harina 1 Kg");
  });

  it("T-212: el aviso informativo de cita confirmada va con la plantilla de aviso (sin botones), no con la de aprobación", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming(msg("limpieza facial"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("mañana a las 3"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    await handleIncoming(msg("sí"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    expect(notifier.sent).toHaveLength(1);
    // Antes no llevaba plantilla y, si la dueña no había escrito en 24h, Meta no lo entregaba.
    expect(notifier.sent[0].plantilla).toBe("aviso");
    // Negocio, cliente con su número (para escribirle desde la notificación) y motivo.
    const [negocio, cliente, motivo] = notifier.sent[0].plantillaParams ?? [];
    expect(notifier.sent[0].plantillaParams).toHaveLength(3);
    expect(negocio).toBe(configConNotify.name);
    expect(cliente).toMatch(/^Laura · \d{7,}$/);
    expect(motivo).toMatch(/^confirmación nueva: /);
    expect(notifier.sent[0].botones).toBeUndefined();
  });
});

describe("handleIncoming — valida y descuenta stock al pedir aprobación (T-21, PR4+PR5)", () => {
  async function driveHastaConfirmar(
    repo: LeadRepository,
    inventory: InventoryRepository,
    notifier: ReturnType<typeof fakeNotifier>,
  ) {
    await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("Laura"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    return handleIncoming(msg("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
  }

  it("con stock suficiente, descuenta y le pide aprobación a la dueña", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 10);
    const notifier = fakeNotifier();

    const { messages } = await driveHastaConfirmar(repo, inventory, notifier);

    expect(repo.leads[0].state).toBe("interesado"); // todavía no "pagado"
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(messages[0].text).toContain("revisión");
    expect(inventory.stock.get("tienda-1|harina")).toBe(8); // 10 - 2, ya descontado
    expect(notifier.sent).toHaveLength(1); // sí se avisó a la dueña
  });

  it("sin stock suficiente, REVIERTE la confirmación y avisa qué falta", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 1); // pide 2, solo hay 1
    const notifier = fakeNotifier();

    const { messages } = await driveHastaConfirmar(repo, inventory, notifier);

    expect(repo.leads[0].state).not.toBe("pagado");
    expect(repo.leads[0].stage).toBe("carrito_abierto"); // vuelve al carrito, no queda a medias
    expect(repo.leads[0].items).toEqual([{ serviceId: "harina", cantidad: 2 }]); // no se pierde el carrito
    expect(messages[0].text).toContain("Harina 1 Kg");
    expect(inventory.stock.get("tienda-1|harina")).toBe(1); // NO se descontó nada
    expect(notifier.sent).toHaveLength(0); // nunca se le pide aprobación a la dueña por algo que no se puede cumplir
  });

  it("T-179: una talla agotada frena la confirmación y se nombra la talla, aunque el producto tenga unidades", async () => {
    const conTallas: BusinessConfig = {
      ...tiendaConNotify,
      services: tiendaConNotify.services.map((s) =>
        s.id === "harina" ? { ...s, detalles: [{ nombre: "Talla", opciones: ["6", "8"] }], stockPorOpcion: { "6": 0, "8": 5 }, stock: 5 } : s,
      ),
    };
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 5);
    await inventory.setStock("tienda-1", "harina::6", 0);
    await inventory.setStock("tienda-1", "harina::8", 5);
    const notifier = fakeNotifier();
    const paso = (t: string) => handleIncoming(msg(t), conTallas, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    // T-219: el motor sin IA ya pide la talla y no anota una agotada; aquí se
    // fuerza la 6 para probar la defensa del final (el inventario al confirmar),
    // que es la que vale si la talla se vende mientras el cliente decide.
    for (const t of ["harina", "Laura", "2", "8", "no, eso es todo"]) await paso(t);
    repo.leads[0].items = [{ serviceId: "harina", cantidad: 2, variante: "6" }];

    const { messages } = await paso("sí");

    expect(repo.leads[0].stage).toBe("carrito_abierto");
    expect(messages[0].text).toContain("Harina 1 Kg (talla 6)");
    expect(inventory.stock.get("tienda-1|harina")).toBe(5); // no se descontó nada: el descuento es todo o nada
    expect(notifier.sent).toHaveLength(0);

    // En la talla 8 sí hay: se descuentan el total y la talla.
    repo.leads[0].items = [{ serviceId: "harina", cantidad: 2, variante: "8" }];
    await paso("no, eso es todo");
    await paso("sí");
    expect(inventory.stock.get("tienda-1|harina")).toBe(3);
    expect(inventory.stock.get("tienda-1|harina::8")).toBe(3);
    expect(notifier.sent).toHaveLength(1);
  });

  it("un producto sin stock configurado nunca bloquea la confirmación", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory(); // "harina" nunca se cargó
    const notifier = fakeNotifier();

    const { messages } = await driveHastaConfirmar(repo, inventory, notifier);

    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(messages[0].text).toContain("revisión");
    expect(notifier.sent).toHaveLength(1);
  });

  it("sin repositorio de inventario (comportamiento de antes del PR4), pide aprobación sin validar nada", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();

    let r = await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    r = await handleIncoming(msg("Laura"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    r = await handleIncoming(msg("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    r = await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    r = await handleIncoming(msg("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);

    expect(r.messages[0].text).toContain("revisión");
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
  });
});

describe("handleIncoming — alerta de stock bajo al dueño (T-22.2)", () => {
  async function driveHastaConfirmar(
    repo: LeadRepository,
    inventory: InventoryRepository,
    notifier: ReturnType<typeof fakeNotifier>,
    config: BusinessConfig = tiendaConNotify,
  ) {
    await handleIncoming(msg("harina"), config, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("Laura"), config, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("2"), config, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("no, eso es todo"), config, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    return handleIncoming(msg("sí"), config, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
  }

  it("con el default (3), vender hasta dejar 2 unidades avisa a la dueña en el mismo mensaje", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 4); // 4 - 2 = 2, <= umbral default 3
    const notifier = fakeNotifier();

    await driveHastaConfirmar(repo, inventory, notifier);

    expect(notifier.sent).toHaveLength(1); // una sola llamada a la dueña
    expect(notifier.sent[0].text).toContain("esperando su aprobación");
    expect(notifier.sent[0].text).toContain("Quedan 2 unidades de Harina 1 Kg");
  });

  it("con stock por encima del umbral, no avisa nada", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 10); // 10 - 2 = 8, muy por encima
    const notifier = fakeNotifier();

    await driveHastaConfirmar(repo, inventory, notifier);

    expect(notifier.sent[0].text).not.toContain("Quedan");
  });

  it("una segunda venta el mismo día no repite la alerta", async () => {
    // Dos clientes distintos comprando lo mismo — la alerta es POR PRODUCTO,
    // no por lead, así que da lo mismo que sea el mismo cliente o no.
    function msg2(text: string): IncomingMessage {
      return { channel: "mock", businessSlug: "estetica-bella", from: "57300000099", text, timestamp: new Date().toISOString() };
    }
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 6);
    const notifier = fakeNotifier();

    // Primera venta (Laura): 6 -> 4 (todavía por encima del umbral 3, sin alerta).
    await driveHastaConfirmar(repo, inventory, notifier);
    expect(notifier.sent[0].text).not.toContain("Quedan");

    // Segunda venta, mismo día, OTRO cliente: 4 -> 2, cruza el umbral,
    // primera alerta del día.
    await handleIncoming(msg2("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg2("Carlos"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg2("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg2("no"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg2("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    expect(notifier.sent[1].text).toContain("Quedan 2 unidades de Harina 1 Kg");

    // Tercera venta el MISMO día, un tercer cliente: 2 -> 1, sigue bajo el
    // umbral, pero NO repite la alerta.
    function msg3(text: string): IncomingMessage {
      return { channel: "mock", businessSlug: "estetica-bella", from: "57300000098", text, timestamp: new Date().toISOString() };
    }
    await handleIncoming(msg3("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg3("Ana"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg3("1"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg3("no"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg3("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    expect(notifier.sent[2].text).not.toContain("Quedan"); // sin segunda alerta
  });

  it("respeta catalogo.stockMinimo del negocio en vez del default", async () => {
    const tiendaUmbralAlto: BusinessConfig = {
      ...tiendaConNotify,
      catalogo: { ...tiendaConNotify.catalogo, stockMinimo: 20 },
    };
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 30); // 30 - 2 = 28, sigue bajo el umbral de 20? no, 28 > 20
    const notifier = fakeNotifier();

    await driveHastaConfirmar(repo, inventory, notifier, tiendaUmbralAlto);
    expect(notifier.sent[0].text).not.toContain("Quedan");

    // Con un umbral de 20, bajar a 15 sí debería avisar.
    const repo2 = new InMemoryRepo();
    const inventory2 = new InMemoryInventory();
    await inventory2.setStock("tienda-1", "harina", 17);
    const notifier2 = fakeNotifier();
    await driveHastaConfirmar(repo2, inventory2, notifier2, tiendaUmbralAlto);
    expect(notifier2.sent[0].text).toContain("Quedan 15 unidades de Harina 1 Kg");
  });

  it("sin repositorio de inventario, no intenta alertar nada (no rompe)", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();

    await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);
    const { messages } = await handleIncoming(msg("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier);

    expect(messages[0].text).toContain("revisión");
    expect(notifier.sent[0].text).not.toContain("Quedan");
  });
});

describe("handleOwnerApproval — la dueña acepta o rechaza por WhatsApp (T-21, PR5)", () => {
  function ownerMsg(text: string): IncomingMessage {
    return { channel: "whatsapp", businessSlug: "tienda", from: "573009998888", text, timestamp: new Date().toISOString() };
  }

  async function driveHastaAprobacion(repo: LeadRepository): Promise<void> {
    await handleIncoming(msg("harina"), tiendaConNotify, repo);
    await handleIncoming(msg("Laura"), tiendaConNotify, repo);
    await handleIncoming(msg("2"), tiendaConNotify, repo);
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo);
    await handleIncoming(msg("sí"), tiendaConNotify, repo);
  }

  it("SÍ acepta el pedido: pasa a 'pagado', y el cliente recibe la confirmación", async () => {
    const repo = new InMemoryRepo();
    await driveHastaAprobacion(repo);
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");

    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("sí"), tiendaConNotify, repo);

    expect(ownerReply.text).toContain("Laura");
    expect(customerReply?.to).toBe("57300000000");
    expect(customerReply?.text).toContain("2x Harina 1 Kg");
    expect(customerReply?.text).toContain("confirmado");
    expect(repo.leads[0].state).toBe("pagado");
    expect(repo.leads[0].stage).toBe("datos_completos");
    expect(repo.leads[0].confirmedAt).toBeDefined();
  });

  it("NO rechaza el pedido: pasa a 'perdido', y el cliente recibe el aviso de rechazo", async () => {
    const repo = new InMemoryRepo();
    await driveHastaAprobacion(repo);

    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("no"), tiendaConNotify, repo);

    expect(ownerReply.text).toContain("rechazado");
    expect(customerReply?.to).toBe("57300000000");
    expect(customerReply?.text).toContain("Laura");
    expect(repo.leads[0].state).toBe("perdido");
    expect(repo.leads[0].stage).toBe("inicio"); // muere de una, no queda a medias
    expect(repo.leads[0].items).toBeUndefined();
  });

  it("una respuesta ambigua no acepta ni rechaza nada — pide que aclare", async () => {
    const repo = new InMemoryRepo();
    await driveHastaAprobacion(repo);

    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("quién es?"), tiendaConNotify, repo);

    expect(ownerReply.text).toMatch(/SÍ|NO/);
    expect(customerReply).toBeUndefined();
    expect(repo.leads[0].stage).toBe("esperando_aprobacion"); // no se tocó
  });

  it("sin ningún pedido pendiente, avisa que no hay nada que aprobar", async () => {
    const repo = new InMemoryRepo();
    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("sí"), tiendaConNotify, repo);

    expect(ownerReply.text).toContain("No hay ningún pedido pendiente");
    expect(customerReply).toBeUndefined();
  });

  it("con dos pedidos pendientes y sin pedidos registrados, un SÍ suelto NO aprueba ninguno (T-31)", async () => {
    const repo = new InMemoryRepo();
    await driveHastaAprobacion(repo); // Laura, contact 57300000000

    // Segundo cliente, pedido más nuevo.
    const msg2 = (text: string): IncomingMessage => ({
      channel: "mock",
      businessSlug: "tienda",
      from: "57300000001",
      text,
      timestamp: new Date().toISOString(),
    });
    await handleIncoming(msg2("harina"), tiendaConNotify, repo);
    await handleIncoming(msg2("Carlos"), tiendaConNotify, repo);
    await handleIncoming(msg2("1"), tiendaConNotify, repo);
    await handleIncoming(msg2("no"), tiendaConNotify, repo);
    await handleIncoming(msg2("sí"), tiendaConNotify, repo);

    expect(repo.leads.filter((l) => l.stage === "esperando_aprobacion")).toHaveLength(2);

    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("sí"), tiendaConNotify, repo);

    // Antes de T-31 se aprobaba el más viejo (FIFO): justo el agujero del fraude.
    expect(ownerReply.text).toContain("no puedo saber");
    expect(customerReply).toBeUndefined();
    expect(repo.leads.every((l) => l.stage === "esperando_aprobacion")).toBe(true);
  });
});

/** LLM falso configurable para probar la red de seguridad del intérprete. */
function fakeLLMWithInterpret(interpreted: string | null): {
  llm: ILLMProvider;
  state: { calls: number };
} {
  const state = { calls: 0 };
  const llm: ILLMProvider = {
    async enhance(ctx) {
      return ctx.draftResponse;
    },
    async extractDateTime() {
      return null;
    },
    async interpret() {
      state.calls++;
      return interpreted;
    },
    async runAgent() {
      return null;
    },
  };
  return { llm, state };
}

describe("handleIncoming — red de seguridad del intérprete IA", () => {
  it("usa la interpretación de la IA para reconocer un mensaje que el motor no entendió", async () => {
    const repo = new InMemoryRepo();
    const { llm, state } = fakeLLMWithInterpret("Limpieza facial");
    await handleIncoming(msg("Hola"), config, repo, new Date(), llm); // → menu_enviado

    const { messages: replies } = await handleIncoming(
      msg("necesito que me dejen la cara brillante"),
      config,
      repo,
      new Date(),
      llm,
    );

    expect(state.calls).toBe(1);
    expect(repo.leads[0].serviceId).toBe("limpieza-facial");
    expect(repo.leads[0].stage).toBe("esperando_nombre");
    expect(replies.length).toBeGreaterThan(0);
  });

  it("si la IA no reconoce nada (interpret null), se queda con el fallback normal", async () => {
    const repo = new InMemoryRepo();
    const { llm, state } = fakeLLMWithInterpret(null);
    await handleIncoming(msg("Hola"), config, repo, new Date(), llm);

    const { messages: replies } = await handleIncoming(msg("asdkjhaskjdh"), config, repo, new Date(), llm);

    expect(state.calls).toBe(1);
    expect(replies[0].text).toBe("no entendí");
  });

  it("sin IA no intenta interpretar y usa el fallback determinista", async () => {
    const repo = new InMemoryRepo();
    await handleIncoming(msg("Hola"), config, repo);

    const { messages: replies } = await handleIncoming(msg("asdkjhaskjdh"), config, repo);

    expect(replies[0].text).toBe("no entendí");
  });

  it("no llama a interpret cuando el motor sí entendió el mensaje", async () => {
    const repo = new InMemoryRepo();
    const { llm, state } = fakeLLMWithInterpret("Limpieza facial");

    await handleIncoming(msg("limpieza facial"), config, repo, new Date(), llm);

    expect(state.calls).toBe(0);
  });
});

describe("handleIncoming — modo agente", () => {
  const configConPersona: BusinessConfig = {
    ...config,
    personas: {
      whatsapp: { name: "Isabella", tone: "cálida", language: "español colombiano" },
    },
  };

  /**
   * LLM falso para el modo agente: cuenta cuántas veces se llama cada método.
   * `counts` es un objeto mutable (no getters) para que el conteo se pueda
   * leer DESPUÉS de esperar `handleIncoming` sin quedar pegado al valor de
   * cuando se creó el fake.
   */
  function fakeAgentLLM(
    runAgentImpl: (input: AgentTurnInput) => Promise<AgentResponse | null>,
  ): { llm: ILLMProvider; counts: { enhanceCalls: number; runAgentCalls: number } } {
    const counts = { enhanceCalls: 0, runAgentCalls: 0 };
    const llm: ILLMProvider = {
      async enhance(ctx) {
        counts.enhanceCalls++;
        return ctx.draftResponse;
      },
      async extractDateTime() {
        return "2026-06-30T15:00:00-05:00";
      },
      async interpret() {
        return null;
      },
      async runAgent(input) {
        counts.runAgentCalls++;
        return runAgentImpl(input);
      },
    };
    return { llm, counts };
  }

  it("T-202: «pasar_a_persona» avisa a la dueña con el motivo y pausa el asistente con ese cliente", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const enviados: { to: string; text: string }[] = [];
    const notifier = { async send(m: { to: string; text: string }) { enviados.push(m); } };
    const conAviso: BusinessConfig = { ...configConPersona, notifyPhoneNumber: "573009998877" };
    const { llm } = fakeAgentLLM(async () => ({
      respuesta: "Ya le paso su mensaje al equipo de la tienda; en breve le escriben.",
      acciones: [{ tipo: "pasar_a_persona", motivo: "pide descuento por 30 unidades" }],
    }));
    const ahora = new Date("2026-12-07T20:00:00.000Z");

    const { messages } = await handleIncoming(msg("si llevo 30 me haces descuento?"), conAviso, repo, ahora, llm, sessionRepo, undefined, notifier);

    expect(messages[0].text).toContain("equipo de la tienda");
    expect(enviados).toHaveLength(1);
    expect(enviados[0].to).toBe("573009998877");
    expect(enviados[0].text).toContain("pide descuento por 30 unidades");
    expect(repo.leads[0].atencionHumanaDesde).toBe(ahora.toISOString());

    // El siguiente mensaje del cliente ya no lo contesta el asistente.
    const siguiente = await handleIncoming(msg("hola?"), conAviso, repo, new Date(ahora.getTime() + 60_000), llm, sessionRepo, undefined, notifier);
    expect(siguiente.messages).toEqual([]);
  });

  it("T-212: el aviso de una consulta sirve con la ventana cerrada: la plantilla trae quién es, su número y la pregunta", async () => {
    // El caso de la prueba real: el cliente preguntó algo que el asistente no
    // sabía y la dueña, que no había escrito ese día, nunca recibió el aviso.
    const repo = new InMemoryRepo();
    const enviados: { text: string; plantilla?: string; plantillaParams?: string[] }[] = [];
    const notifier = { async send(m: { to: string; text: string; plantilla?: string; plantillaParams?: string[] }) { enviados.push(m); } };
    const conAviso: BusinessConfig = { ...configConPersona, notifyPhoneNumber: "573009998877" };
    const { llm } = fakeAgentLLM(async () => ({
      respuesta: "No tengo esa información, la consulto con la tienda y le cuento.",
      acciones: [{ tipo: "consultar_tienda", pregunta: "¿la tela es rígida?" }],
    }));

    const resultado = await handleIncoming(msg("la tela es rigida?"), conAviso, repo, new Date("2026-12-07T20:00:00.000Z"), llm, new SessionMemoryRepository(), undefined, notifier);
    // T-199b: la pregunta sale en el resultado, para que el canal la guarde en Preguntas del portal.
    expect(resultado.consultasTienda).toEqual([{ pregunta: "¿la tela es rígida?", contacto: repo.leads[0].contact }]);

    expect(enviados).toHaveLength(1);
    expect(enviados[0].plantilla).toBe("aviso");
    const [negocio, cliente, motivo] = enviados[0].plantillaParams!;
    expect(negocio).toBe(conAviso.name);
    expect(cliente).toMatch(/\d{7,}/);
    expect(motivo).toContain("«¿la tela es rígida?»");
  });

  it("T-205: con los datos de cierre completos, la dueña recibe el pedido por WhatsApp y el asistente se pausa", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const enviados: { to: string; text: string }[] = [];
    const notifier = { async send(m: { to: string; text: string }) { enviados.push(m); } };
    const conCierre: BusinessConfig = {
      ...configConPersona,
      notifyPhoneNumber: "573009998877",
      services: [{ id: "bermuda", name: "Bermuda Baggy", description: "", price: 75000, modo: "pedido" }],
      pedidos: { enabled: true, pregunta: "¿Recoger o envío?", opciones: ["Recoger", "Envío"], mensajeCierre: "Regálame tus datos para enviarte {producto}." },
    };
    const { llm } = fakeAgentLLM(async () => ({
      respuesta: "¡Gracias! Ya le paso su pedido a la asesora.",
      acciones: [
        { tipo: "guardar_cantidad", servicioId: "bermuda", cantidad: 1 },
        { tipo: "datos_cierre", nombre: "Laura Gomez", direccion: "Calle 10 # 20-30", formaPago: "Contraentrega" },
      ],
    }));
    const ahora = new Date("2026-12-07T20:00:00.000Z");

    await handleIncoming(msg("Laura Gomez, Calle 10 # 20-30, contraentrega"), conCierre, repo, ahora, llm, sessionRepo, undefined, notifier);

    expect(enviados).toHaveLength(1);
    expect(enviados[0].text).toContain("Bermuda Baggy");
    expect(enviados[0].text).toContain("Forma de pago: Contraentrega");
    // T-212: con la ventana cerrada, la plantilla nombra al cliente con el nombre que acaba de dar y su número.
    expect((enviados[0] as { plantillaParams?: string[] }).plantillaParams?.[1]).toMatch(/^Laura Gomez · \d{7,}$/);
    // T-215: y el motivo trae qué compró y a dónde mandarlo, sin abrir el portal.
    const motivo = (enviados[0] as { plantillaParams?: string[] }).plantillaParams?.[2] ?? "";
    expect(motivo).toContain("1× Bermuda Baggy");
    expect(motivo).toContain("Dirección: Calle 10 # 20-30");
    expect(motivo).toContain("Pago: Contraentrega");
    expect(repo.leads[0].atencionHumanaDesde).toBe(ahora.toISOString());
  });

  it("T-202: sin número de Notificaciones no se pausa (nadie se enteraría)", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const { llm } = fakeAgentLLM(async () => ({
      respuesta: "Ya le paso su mensaje al equipo.",
      acciones: [{ tipo: "pasar_a_persona", motivo: "queja" }],
    }));
    await handleIncoming(msg("quiero poner una queja"), { ...configConPersona, notifyPhoneNumber: undefined }, repo, new Date(), llm, sessionRepo);
    expect(repo.leads[0].atencionHumanaDesde).toBeUndefined();
  });

  it("con persona + sessionRepo + IA, usa el agente y NO reformula con enhance()", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const { llm, counts } = fakeAgentLLM(async () => ({
      respuesta: "¡Hola! ¿Qué servicio te interesa?",
      acciones: [],
    }));

    const { messages: replies, modo, motivoFallback, diagnostico } = await handleIncoming(
      msg("Hola"),
      configConPersona,
      repo,
      new Date(),
      llm,
      sessionRepo,
    );

    expect(counts.runAgentCalls).toBe(1);
    expect(counts.enhanceCalls).toBe(0);
    expect(replies[0].text).toBe("¡Hola! ¿Qué servicio te interesa?");
    expect(modo).toBe("agente");
    expect(motivoFallback).toBeUndefined();
    // T-237: el diagnóstico del agente llega hasta el canal, para el registro de turnos.
    expect(diagnostico).toEqual({ acciones: [], bloqueos: [], reemplazada: false });
  });

  it("T-238: la IA ve lo que el cliente ya compró (y un pedido rechazado no cuenta)", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const pedidos = new SupabasePedidoRepository(makeFakeSupabaseDb());
    const vistas: AgentTurnInput[] = [];
    const { llm } = fakeAgentLLM(async (input) => {
      vistas.push(input);
      return { respuesta: "¡Hola de nuevo!", acciones: [] };
    });
    const turno = (texto: string) =>
      handleIncoming(msg(texto), configConPersona, repo, new Date(), llm, sessionRepo, undefined, undefined, undefined, "neg-1", undefined, undefined, undefined, pedidos);

    await turno("Hola");
    // Primera vez: no hay compras.
    expect(vistas[0].comprasAnteriores).toBeUndefined();

    const leadId = repo.leads[0].id;
    const base = { negocio: "neg-1", leadId, contacto: repo.leads[0].contact, total: 120000, moneda: "COP" };
    await pedidos.crear({ ...base, estado: "entregado", items: [{ serviceId: "limpieza-facial", nombre: "Limpieza facial", cantidad: 1, precioUnitario: 120000 }] });
    await pedidos.crear({ ...base, estado: "rechazado", items: [{ serviceId: "unas", nombre: "Uñas", cantidad: 1, precioUnitario: 60000 }] });

    await turno("Quiero lo mismo de la otra vez");
    expect(vistas[1].comprasAnteriores).toHaveLength(1);
    expect(vistas[1].comprasAnteriores![0].productos).toEqual(["1 × Limpieza facial"]);
  });

  it("sin sessionRepo, no usa el agente (cae al motor determinista puro, sin reformular)", async () => {
    // Igual que el modo guiado sin sessionRepo: ninguno de los dos puede
    // guardar historial, así que ninguno de los dos se ejecuta.
    const repo = new InMemoryRepo();
    const { llm, counts } = fakeAgentLLM(async () => ({
      respuesta: "no debería usarse",
      acciones: [],
    }));

    const { messages: replies, modo, motivoFallback } = await handleIncoming(
      msg("limpieza facial"),
      configConPersona,
      repo,
      new Date(),
      llm,
      undefined,
    );

    expect(counts.runAgentCalls).toBe(0);
    expect(counts.enhanceCalls).toBe(0);
    expect(replies[0].text).not.toBe("no debería usarse");
    expect(repo.leads[0].serviceId).toBe("limpieza-facial");
    expect(modo).toBe("guiado");
    expect(motivoFallback).toContain("faltan requisitos");
  });

  it("con modo 'guiado' explícito, no usa el agente aunque haya persona+IA+sessionRepo (no es un fallback)", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const configGuiado: BusinessConfig = {
      ...configConPersona,
      ai: { enabled: true, modo: "guiado" },
    };
    const { llm, counts } = fakeAgentLLM(async () => ({ respuesta: "no debería usarse", acciones: [] }));

    const { messages: replies, modo, motivoFallback } = await handleIncoming(
      msg("limpieza facial"),
      configGuiado,
      repo,
      new Date(),
      llm,
      sessionRepo,
    );

    expect(counts.runAgentCalls).toBe(0);
    expect(replies[0].text).not.toBe("no debería usarse");
    // Guiado configurado a propósito: no es un fallback, así que no lleva motivo.
    expect(modo).toBe("guiado");
    expect(motivoFallback).toBeUndefined();
  });

  it("T-209: si el agente falla (runAgent lanza), cae al motor determinista y su borrador sale SIN reformular", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const { llm, counts } = fakeAgentLLM(async () => {
      throw new Error("proveedor caído");
    });

    const { messages: replies, modo, motivoFallback } = await handleIncoming(
      msg("limpieza facial"),
      configConPersona,
      repo,
      new Date(),
      llm,
      sessionRepo,
    );

    // La reformulación podía agregar datos que no existen (en el examen, "la tela es stretch").
    expect(counts.enhanceCalls).toBe(0);
    expect(replies.length).toBeGreaterThan(0);
    expect(repo.leads[0].serviceId).toBe("limpieza-facial"); // el motor determinista sí lo reconoció
    // El historial se guarda igual, para que el próximo turno tenga el contexto.
    const m = msg("x");
    const sesion = await sessionRepo.getOrCreate(configConPersona.slug, m.from, m.channel);
    expect(sesion.history.length).toBeGreaterThan(0);
    expect(modo).toBe("guiado");
    expect(motivoFallback).toContain("no devolvió un turno válido");
  });

  it("al confirmar vía agente, agenda en el calendario y avisa a la dueña", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const cal = makeFakeCalendar();
    const sent: { to: string; text: string }[] = [];
    const notifier = { async send(m: { to: string; text: string }) { sent.push(m); } };
    const configConNotifyYPersona: BusinessConfig = {
      ...configConPersona,
      notifyPhoneNumber: "573009998888",
    };

    const { llm } = fakeAgentLLM(async () => ({
      respuesta: "¡Listo Laura! Tu cita quedó agendada.",
      acciones: [
        { tipo: "elegir_servicio", servicioId: "limpieza-facial" },
        { tipo: "guardar_nombre", nombre: "Laura" },
        { tipo: "guardar_fecha", fecha: "mañana a las 3" },
        { tipo: "confirmar" },
      ],
    }));

    await handleIncoming(
      msg("quiero limpieza facial, soy Laura, mañana a las 3, confirmo"),
      configConNotifyYPersona,
      repo,
      new Date(),
      llm,
      sessionRepo,
      cal,
      notifier,
    );

    expect(repo.leads[0].stage).toBe("datos_completos");
    expect(cal.events).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("Laura");
  });

  it("persiste el historial de sesión (mensaje del cliente + respuesta del agente)", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const { llm } = fakeAgentLLM(async () => ({
      respuesta: "¡Hola! ¿Qué servicio te interesa?",
      acciones: [],
    }));

    await handleIncoming(msg("Hola"), configConPersona, repo, new Date(), llm, sessionRepo);

    const session = await sessionRepo.getOrCreate("estetica-bella", "57300000000", "mock");
    expect(session.history).toHaveLength(2);
    expect(session.history[0]).toMatchObject({ role: "user", text: "Hola" });
    expect(session.history[1]).toMatchObject({
      role: "assistant",
      text: "¡Hola! ¿Qué servicio te interesa?",
    });
  });
});

describe("handleIncoming — validación de horario de atención (T-20)", () => {
  // fakeLLM() extrae siempre "2026-06-30T15:00:00-05:00" — martes 15:00 en Bogotá.
  const HORARIO_MARTES_ANGOSTO: DiaAtencion[] = [
    { dow: 2, abierto: true, tramos: [{ desde: "09:00", hasta: "13:00" }] },
  ];
  const HORARIO_MARTES_AMPLIO: DiaAtencion[] = [
    { dow: 2, abierto: true, tramos: [{ desde: "09:00", hasta: "19:00" }] },
  ];

  it("rechaza una fecha fuera de horario: no confirma, limpia la fecha y avisa la alternativa", async () => {
    const repo = new InMemoryRepo();
    const configConHorarios: BusinessConfig = { ...config, horarios: HORARIO_MARTES_ANGOSTO };
    await handleIncoming(msg("limpieza facial"), configConHorarios, repo, new Date(), fakeLLM());
    await handleIncoming(msg("Laura"), configConHorarios, repo, new Date(), fakeLLM());

    const { messages } = await handleIncoming(
      msg("mañana a las 3"), configConHorarios, repo, new Date(), fakeLLM(),
    );

    expect(repo.leads[0].stage).toBe("esperando_fecha");
    expect(repo.leads[0].tentativeDate).toBeUndefined();
    expect(repo.leads[0].appointmentAt).toBeUndefined();
    expect(messages[0].text).toMatch(/martes/i);
  });

  it("acepta una fecha dentro del horario: confirma normalmente y persiste appointmentAt", async () => {
    const repo = new InMemoryRepo();
    const configConHorarios: BusinessConfig = { ...config, horarios: HORARIO_MARTES_AMPLIO };
    await handleIncoming(msg("limpieza facial"), configConHorarios, repo, new Date(), fakeLLM());
    await handleIncoming(msg("Laura"), configConHorarios, repo, new Date(), fakeLLM());
    await handleIncoming(msg("mañana a las 3"), configConHorarios, repo, new Date(), fakeLLM());

    expect(repo.leads[0].stage).toBe("esperando_confirmacion");
    expect(repo.leads[0].appointmentAt).toBe("2026-06-30T15:00:00-05:00");
  });

  it("sin IA no valida nada (no hay forma de resolver la fecha a ISO) — comportamiento igual a antes de T-20", async () => {
    const repo = new InMemoryRepo();
    const configConHorarios: BusinessConfig = { ...config, horarios: HORARIO_MARTES_ANGOSTO };
    await handleIncoming(msg("limpieza facial"), configConHorarios, repo);
    await handleIncoming(msg("Laura"), configConHorarios, repo);
    await handleIncoming(msg("mañana a las 3"), configConHorarios, repo);

    expect(repo.leads[0].stage).toBe("esperando_confirmacion");
    expect(repo.leads[0].appointmentAt).toBeUndefined();
  });

  it("sin horarios cargados, cualquier fecha se acepta (comportamiento igual a antes de T-20)", async () => {
    const repo = new InMemoryRepo();
    await handleIncoming(msg("limpieza facial"), config, repo, new Date(), fakeLLM());
    await handleIncoming(msg("Laura"), config, repo, new Date(), fakeLLM());
    await handleIncoming(msg("mañana a las 3"), config, repo, new Date(), fakeLLM());

    expect(repo.leads[0].stage).toBe("esperando_confirmacion");
    expect(repo.leads[0].appointmentAt).toBe("2026-06-30T15:00:00-05:00");
  });
});

describe("handleIncoming — cierre automático de la cita cumplida (T-20)", () => {
  it("un lead con cita de la semana pasada sale en recurrente/inicio y NO crea un segundo evento", async () => {
    const repo = new InMemoryRepo();
    const cal = makeFakeCalendar();
    await driveUntilConfirm(repo, fakeLLM(), cal);
    await handleIncoming(msg("sí"), config, repo, new Date("2026-06-23T10:00:00.000Z"), fakeLLM(), undefined, cal);
    expect(cal.events).toHaveLength(1);
    // La cita quedó para "2026-06-30T15:00:00-05:00" (fakeLLM). Un mensaje
    // varios días después de esa fecha debe encontrar la cita ya cumplida.
    const muchoDespues = new Date("2026-07-10T10:00:00.000Z");

    const { messages: replies } = await handleIncoming(msg("Hola"), config, repo, muchoDespues, fakeLLM(), undefined, cal);

    expect(repo.leads).toHaveLength(1);
    // El cierre pasa ANTES de procesar el mensaje: el lead entra a "Hola" ya
    // en recurrente/inicio, y el motor determinista lo lleva de ahí al menú
    // normal (igual que a cualquier lead nuevo) — no se queda pegado a la
    // cita vieja.
    expect(repo.leads[0].state).toBe("recurrente");
    expect(repo.leads[0].stage).toBe("menu_enviado");
    expect(repo.leads[0].name).toBe("Laura"); // se conserva: es un cliente que vuelve
    expect(repo.leads[0].appointmentAt).toBeUndefined();
    expect(cal.events).toHaveLength(1); // ningún evento nuevo por el "Hola"
    expect(replies.length).toBeGreaterThan(0);
  });

  it("una cita confirmada el mismo día NO se cierra (todavía no pasó el fin del día de la cita)", async () => {
    const repo = new InMemoryRepo();
    await driveUntilConfirm(repo, fakeLLM(), undefined);
    await handleIncoming(msg("sí"), config, repo, new Date("2026-06-30T10:00:00-05:00"), fakeLLM());

    await handleIncoming(msg("gracias!"), config, repo, new Date("2026-06-30T20:00:00-05:00"), fakeLLM());

    // Nota: no se afirma nada sobre `stage` acá — el bug ya documentado del
    // motor determinista con "datos_completos" (T-20, PR 6) es un problema
    // aparte; lo que importa para PR 4 es que el cierre automático no
    // dispare de más el mismo día.
    expect(repo.leads[0].state).not.toBe("recurrente");
    expect(repo.leads[0].appointmentAt).toBe("2026-06-30T15:00:00-05:00");
  });
});

describe("handleIncoming — reinicio por inactividad (T-20)", () => {
  const configGuiadoConPersona: BusinessConfig = {
    ...config,
    personas: {
      whatsapp: { name: "Isabella", tone: "cálida", language: "español colombiano" },
    },
    // "guiado" explícito: así el turno pasa siempre por enhance()/sessionRepo,
    // sin depender de si el fake del agente decide usarse o no.
    ai: { enabled: true, modo: "guiado" },
  };

  function msgAt(text: string, timestamp: string): IncomingMessage {
    return {
      channel: "mock",
      businessSlug: "estetica-bella",
      from: "57300000000",
      text,
      timestamp,
    };
  }

  it("tras 25h de inactividad, un lead a medias vuelve a 'nuevo' y el hilo de charla arranca vacío", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const t0 = new Date("2026-06-01T10:00:00.000Z");
    await handleIncoming(msgAt("limpieza facial", t0.toISOString()), configGuiadoConPersona, repo, t0, fakeLLM(), sessionRepo);
    await handleIncoming(msgAt("Laura", t0.toISOString()), configGuiadoConPersona, repo, t0, fakeLLM(), sessionRepo);
    expect(repo.leads[0].stage).toBe("esperando_fecha");
    expect(repo.leads[0].name).toBe("Laura");

    const t1 = new Date(t0.getTime() + 25 * 60 * 60 * 1000); // +25h: inactivo
    await handleIncoming(msgAt("Hola", t1.toISOString()), configGuiadoConPersona, repo, t1, fakeLLM(), sessionRepo);

    // Los datos capturados (nombre, servicio) se perdieron: el lead vuelve a
    // "nuevo" y el "Hola" lo lleva de ahí al menú normal, como a cualquiera.
    expect(repo.leads[0].name).toBeUndefined();
    expect(repo.leads[0].serviceId).toBeUndefined();
    expect(repo.leads[0].state).toBe("nuevo");

    // El hilo de charla arrancó vacío: solo quedan las 2 entradas de ESTE
    // turno (usuario + asistente), no las de los dos turnos previos.
    const session = await sessionRepo.getOrCreate("estetica-bella", "57300000000", "mock");
    expect(session.history).toHaveLength(2);
    expect(session.history[0]).toMatchObject({ role: "user", text: "Hola" });
  });

  it("una cita futura confirmada NO se toca aunque pasen 25h sin que el cliente escriba", async () => {
    const repo = new InMemoryRepo();
    const t0 = new Date("2026-06-20T10:00:00.000Z"); // bien antes de la cita (2026-06-30)
    await handleIncoming(msgAt("limpieza facial", t0.toISOString()), config, repo, t0, fakeLLM());
    await handleIncoming(msgAt("Laura", t0.toISOString()), config, repo, t0, fakeLLM());
    await handleIncoming(msgAt("mañana a las 3", t0.toISOString()), config, repo, t0, fakeLLM());
    await handleIncoming(msgAt("sí", t0.toISOString()), config, repo, t0, fakeLLM());
    expect(repo.leads[0].stage).toBe("datos_completos");

    const t1 = new Date(t0.getTime() + 25 * 60 * 60 * 1000); // +25h, sigue antes de la cita
    await handleIncoming(msgAt("gracias!", t1.toISOString()), config, repo, t1, fakeLLM());

    expect(repo.leads[0].stage).toBe("datos_completos");
    expect(repo.leads[0].name).toBe("Laura");
    expect(repo.leads[0].appointmentAt).toBe("2026-06-30T15:00:00-05:00");
  });
});

describe("handleIncoming — visión por imagen (T-23.5)", () => {
  const repuestos: BusinessConfig = {
    ...config,
    slug: "taller",
    services: [
      {
        id: "filtro-toyota",
        name: "Filtro de aceite Toyota",
        description: "Referencia FA-2201",
        price: 45000,
        keywords: ["fa-2201"],
      },
      {
        id: "filtro-mazda",
        name: "Filtro de aire Mazda",
        description: "Referencia FR-100",
        price: 38000,
        categoria: "Filtros",
        keywords: ["fr-100"],
      },
      {
        id: "otro-filtro",
        name: "Filtro de combustible",
        description: "x",
        price: 30000,
        categoria: "Filtros",
        keywords: ["fc-900"],
      },
    ],
  };

  const farmacia: BusinessConfig = {
    ...config,
    slug: "farmacia",
    rubro: "Farmacia",
    services: [
      { id: "acetaminofen", name: "Acetaminofén MK 500mg", description: "x", price: 8000, keywords: ["acetaminofen"] },
    ],
  };

  function imageMsg(businessSlug: string, caption = ""): IncomingMessage {
    return {
      channel: "whatsapp",
      businessSlug,
      from: "57300000000",
      text: caption,
      timestamp: new Date().toISOString(),
      image: { mediaId: "media-1", mimeType: "image/jpeg" },
    };
  }

  function fakeVisionLLM(descripcion: Awaited<ReturnType<NonNullable<ILLMProvider["describeImage"]>>>): ILLMProvider {
    return {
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
      async describeImage() {
        return descripcion;
      },
    };
  }

  const media = { base64: "QUJDMTIzQkFTRTY0", mimeType: "image/jpeg" };
  const fakeMediaDownloader = () => async () => media;

  it("1 candidato (match exacto por referencia): afirma el producto y el precio", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM({
      tipoProducto: "filtro",
      textoVisible: ["FA-2201"],
      esRecipeMedico: false,
      confianza: "alta",
    });
    const { messages } = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toContain("Filtro de aceite Toyota");
    expect(messages[0].text).toContain("45.000");
  });

  it("2-3 candidatos (solo categoría): propone las opciones y pregunta", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM({
      tipoProducto: "filtro",
      textoVisible: [],
      categoria: "Filtros",
      esRecipeMedico: false,
      confianza: "media",
    });
    const { messages } = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );
    expect(messages[0].text).toContain("Filtro de aire Mazda");
    expect(messages[0].text).toContain("Filtro de combustible");
    expect(messages[0].text).not.toContain("Filtro de aceite Toyota"); // no matchea esa categoría/ref
  });

  describe("T-156: captura del catálogo de un mayorista", () => {
    const jeans: BusinessConfig = {
      ...repuestos,
      slug: "jeans",
      name: "Jeans al por mayor",
      currency: "COP",
      services: [
        {
          id: "ref-b1167",
          name: "Skinny dama jean stretch tiro alto 2 pinzas moldeador tono azul claro",
          description: "",
          price: 129900,
          modo: "pedido",
          referencia: "B1167",
          categoria: "Skinny",
          detalles: [
            { nombre: "Talla", opciones: ["6", "8", "10"] },
            { nombre: "Color", opciones: ["Azul claro"] },
          ],
        },
        { id: "ref-b1168", name: "Skinny dama jean stretch tiro alto 3 pinzas clasico tono azul claro", description: "", price: 129900, modo: "pedido", referencia: "B1168", categoria: "Skinny" },
        { id: "ref-b900", name: "Short dama jean stretch urbano tono negro", description: "", price: 89900, modo: "pedido", referencia: "B900", categoria: "Short" },
        { id: "ref-b203", name: "Bota dama jean stretch clasico tono azul hielo", description: "", price: 119900, modo: "pedido", referencia: "B203", categoria: "Bota" },
        { id: "ref-b536", name: "Overol dama jean stretch clasico tono gris", description: "", price: 143000, modo: "pedido", referencia: "B536", categoria: "Overol" },
        { id: "ref-b704", name: "Mom dama jean rigido cargo tono blanco", description: "", price: 109900, modo: "pedido", referencia: "B704", categoria: "Mom" },
      ],
    };
    const enviar = (descripcion: Parameters<typeof fakeVisionLLM>[0], sessionRepo?: SessionMemoryRepository) =>
      handleIncoming(imageMsg("jeans", "tienes este?"), jeans, new InMemoryRepo(), new Date(), fakeVisionLLM(descripcion), sessionRepo, undefined, undefined, undefined, undefined, fakeMediaDownloader());

    it("con la referencia en la captura, afirma el producto con referencia y precio, y pide talla y color", async () => {
      const sessionRepo = new SessionMemoryRepository();
      const { messages } = await enviar(
        { tipoProducto: "jean", textoVisible: ["REF 1167", "$129.900"], esRecipeMedico: false, confianza: "alta" },
        sessionRepo,
      );
      const texto = messages[0].text.replace(/\u00a0/g, " ");
      expect(texto).toContain("B1167 · Skinny");
      expect(texto).toContain("$ 129.900");
      expect(texto).toContain("en qué talla y color");
      expect(texto).not.toContain("B900");
      // El historial guarda cuál era, para el siguiente mensaje del cliente.
      const m = imageMsg("jeans");
      const sesion = await sessionRepo.getOrCreate(m.businessSlug, m.from, m.channel);
      expect(sesion.history[0].text).toContain("B1167");
    });

    it("T-161: con una referencia que no es del catálogo, dice cuál leyó (no «no alcanzo a ver»)", async () => {
      const { messages } = await enviar({
        tipoProducto: "jean",
        textoVisible: ["REF:0134"],
        atributos: ["skinny", "azul claro"],
        esRecipeMedico: false,
        confianza: "alta",
      });
      expect(messages[0].text).toContain("Veo la referencia 0134 en la imagen, pero no la encuentro");
      expect(messages[0].text).not.toContain("No alcanzo a ver");
      expect(messages[0].text).toContain("B1167");
    });

    it("sin referencia visible, ofrece parecidos y pide confirmar", async () => {
      const { messages } = await enviar({
        tipoProducto: "jean",
        textoVisible: [],
        atributos: ["skinny", "azul claro"],
        esRecipeMedico: false,
        confianza: "media",
      });
      expect(messages[0].text).toContain("No alcanzo a ver la referencia");
      expect(messages[0].text).toContain("B1167");
      expect(messages[0].text).toContain("B1168");
      expect(messages[0].text).toContain("¿Es alguno de estos?");
    });
  });

  it("0 candidatos: pide el nombre o la referencia por texto, nunca inventa un producto", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM({
      tipoProducto: "algo que no existe en el catálogo",
      textoVisible: [],
      esRecipeMedico: false,
      confianza: "baja",
    });
    const { messages } = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );
    expect(messages[0].text.toLowerCase()).toMatch(/nombre|referencia/);
    for (const s of repuestos.services) {
      expect(messages[0].text).not.toContain(s.name);
    }
  });

  it("récipe médico en rubro farmacéutico: rechaza y NUNCA busca el producto (§1.4, regla dura)", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM({
      tipoProducto: "fórmula médica",
      textoVisible: ["Acetaminofén 500mg"],
      esRecipeMedico: true,
      confianza: "alta",
    });
    const { messages } = await handleIncoming(
      imageMsg("farmacia"),
      farmacia,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );
    expect(messages[0].text).toMatch(/en persona|farmacia/i);
    expect(messages[0].text).not.toContain("Acetaminofén MK");
  });

  it("un récipe en un rubro que NO es farmacéutico sí se procesa normalmente", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM({
      tipoProducto: "filtro",
      textoVisible: ["FA-2201"],
      esRecipeMedico: true, // el modelo lo marca, pero el negocio no es farmacia
      confianza: "alta",
    });
    const { messages } = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );
    expect(messages[0].text).toContain("Filtro de aceite Toyota");
  });

  it("si no se puede descargar la imagen, cae al mensaje de respaldo sin romper la charla", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM({
      tipoProducto: "x",
      textoVisible: [],
      esRecipeMedico: false,
      confianza: "baja",
    });
    const { messages } = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => null,
    );
    expect(messages[0].text).toMatch(/no pude ver/i);
  });

  it("si describeImage devuelve null (JSON inválido), cae al mensaje de respaldo", async () => {
    const repo = new InMemoryRepo();
    const llm = fakeVisionLLM(null);
    const { messages } = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );
    expect(messages[0].text).toMatch(/no pude ver/i);
  });

  it("sin llm o sin mediaDownloader, cae al mensaje de respaldo (nunca revienta)", async () => {
    const repo = new InMemoryRepo();
    const sinLlm = await handleIncoming(imageMsg("taller"), repuestos, repo, new Date());
    expect(sinLlm.messages[0].text).toMatch(/no pude ver/i);

    const sinDownloader = await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      fakeVisionLLM({ tipoProducto: "x", textoVisible: [], esRecipeMedico: false, confianza: "alta" }),
    );
    expect(sinDownloader.messages[0].text).toMatch(/no pude ver/i);
  });

  it("nunca persiste la imagen: ni en el lead ni en el historial de sesión, solo texto", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    const llm = fakeVisionLLM({
      tipoProducto: "filtro",
      marca: "Toyota",
      textoVisible: ["FA-2201"],
      esRecipeMedico: false,
      confianza: "alta",
    });
    await handleIncoming(
      imageMsg("taller"),
      repuestos,
      repo,
      new Date(),
      llm,
      sessionRepo,
      undefined,
      undefined,
      undefined,
      undefined,
      fakeMediaDownloader(),
    );

    // El repo de leads ni se toca: una imagen no crea/actualiza un lead por sí sola.
    expect(repo.leads).toHaveLength(0);

    // El historial de sesión queda en texto — nunca el base64 de la imagen.
    const session = await sessionRepo.getOrCreate("taller", "57300000000", "whatsapp");
    expect(session.history).toHaveLength(2);
    expect(session.history[0].text).toBe("[imagen] Toyota filtro");
    expect(session.history[0].text).not.toContain(media.base64);
    expect(session.history[1].text).not.toContain(media.base64);
    expect(JSON.stringify(session.history)).not.toContain(media.base64);
  });
});

describe("handleIncoming — confirmación de pago con comprobante (T-24.4)", () => {
  class InMemoryComprobantes implements ComprobanteRepository {
    comprobantes: Comprobante[] = [];
    async crear(nuevo: NuevoComprobante): Promise<Comprobante> {
      if (
        nuevo.referencia &&
        this.comprobantes.some((c) => c.negocio === nuevo.negocio && c.referencia === nuevo.referencia)
      ) {
        throw new Error(`referencia repetida: ${nuevo.referencia}`);
      }
      const comprobante: Comprobante = {
        ...nuevo,
        id: `c-${this.comprobantes.length + 1}`,
        estado: "pendiente",
        creadoEn: new Date().toISOString(),
      };
      this.comprobantes.push(comprobante);
      return comprobante;
    }
    async listar(negocio: string): Promise<Comprobante[]> {
      return this.comprobantes.filter((c) => c.negocio === negocio);
    }
    async actualizarEstado(id: string, estado: Comprobante["estado"]): Promise<void> {
      const comprobante = this.comprobantes.find((c) => c.id === id);
      if (comprobante) comprobante.estado = estado;
    }
    imagenes = new Map<string, string>();
    async adjuntarImagen(id: string, _negocio: string, imagen: { base64: string }): Promise<void> {
      this.imagenes.set(id, imagen.base64);
    }
  }

  const tiendaConPagos: BusinessConfig = {
    ...tiendaConNotify,
    slug: "tienda-pagos",
    pagos: { requiereComprobante: true, telefonoDestino: "3001112233" },
  };

  function fakePaymentLLM(
    receipt: Awaited<ReturnType<NonNullable<ILLMProvider["describePaymentReceipt"]>>>,
  ): ILLMProvider {
    return {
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
        return receipt;
      },
    };
  }

  const media = { base64: "UkVDSUJPMTIz", mimeType: "image/jpeg" };
  const fakeMediaDownloader = () => async () => media;

  function paymentMsg(): IncomingMessage {
    return {
      channel: "whatsapp",
      // Mismo businessSlug que usa msg() — es la clave con la que InMemoryRepo
      // encuentra el lead que se armó con los mensajes de texto anteriores.
      businessSlug: "estetica-bella",
      from: "57300000000",
      text: "",
      timestamp: new Date().toISOString(),
      image: { mediaId: "media-1", mimeType: "image/jpeg" },
    };
  }

  async function driveHastaEsperandoComprobante(
    repo: LeadRepository,
    inventory: InventoryRepository,
    notifier: ReturnType<typeof fakeNotifier>,
  ) {
    await handleIncoming(msg("harina"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-pagos-1");
    await handleIncoming(msg("Laura"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-pagos-1");
    await handleIncoming(msg("2"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-pagos-1");
    await handleIncoming(msg("no, eso es todo"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-pagos-1");
    return handleIncoming(msg("sí"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-pagos-1");
  }

  it("al confirmar el pedido, pide el comprobante en vez de avisar a la dueña de una — y ya descontó el stock", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();

    const { messages } = await driveHastaEsperandoComprobante(repo, inventory, notifier);

    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(messages[0].text.toLowerCase()).toMatch(/comprobante/);
    expect(notifier.sent).toHaveLength(0); // todavía NO se avisó a la dueña
    expect(inventory.stock.get("tienda-pagos-1|harina")).toBe(8); // ya descontado, antes de cualquier comprobante
  });

  it("con el comprobante legible, avisa a la dueña con el resumen + señales y nunca le confirma el pago al cliente", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();
    const comprobantes = new InMemoryComprobantes();
    await driveHastaEsperandoComprobante(repo, inventory, notifier);

    const llm = fakePaymentLLM({
      banco: "nequi",
      referencia: "M12345678",
      monto: 10000,
      moneda: "COP",
      legible: "completo",
    });
    const { messages } = await handleIncoming(
      paymentMsg(),
      tiendaConPagos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      notifier,
      inventory,
      "tienda-pagos-1",
      fakeMediaDownloader(),
      comprobantes,
    );

    // Al cliente: nunca "confirmado"/"recibido tu pago" — solo que se lo pasamos a la dueña.
    expect(messages[0].text.toLowerCase()).not.toMatch(/confirmad|pago recibido/);
    expect(messages[0].text.toLowerCase()).toMatch(/se lo pas/);

    // A la dueña: si le llegó el aviso con los datos del comprobante.
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].text).toContain("nequi");
    expect(notifier.sent[0].text).toContain("M12345678");
    expect(notifier.sent[0].text).toContain("Responda SÍ para aceptarlo o NO para rechazarlo.");

    // El comprobante quedó guardado.
    expect(comprobantes.comprobantes).toHaveLength(1);
    expect(comprobantes.comprobantes[0].referencia).toBe("M12345678");
  });

  it("T-153: con varias cuentas, le dice a la dueña a cuál llegó el pago", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();
    await driveHastaEsperandoComprobante(repo, inventory, notifier);
    const conCuentas: BusinessConfig = {
      ...tiendaConPagos,
      pagos: {
        requiereComprobante: true,
        cuentas: [
          { entidad: "Provincial", tipo: "ahorros", numero: "0108 0000 44 5555666677", titular: "Luis Rojas" },
          { entidad: "Banesco", tipo: "corriente", numero: "0134 0000 88888 9991234", titular: "Luis Rojas" },
        ],
      },
    };
    const llm = fakePaymentLLM({ banco: "Mercantil", referencia: "998877", cuentaDestino: "****1234", legible: "completo" });
    await handleIncoming(paymentMsg(), conCuentas, repo, new Date(), llm, undefined, undefined, notifier, inventory, "tienda-pagos-1", fakeMediaDownloader(), new InMemoryComprobantes());

    expect(notifier.sent[0].text).toContain("🏦 Llegó a: Banesco · Luis Rojas (…1234)");
  });

  it("T-153: si no se ve a cuál de sus cuentas llegó, se lo dice para que revise", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();
    await driveHastaEsperandoComprobante(repo, inventory, notifier);
    const conCuentas: BusinessConfig = {
      ...tiendaConPagos,
      pagos: {
        requiereComprobante: true,
        cuentas: [
          { entidad: "Provincial", tipo: "ahorros", numero: "01080000445555666677" },
          { entidad: "Banesco", tipo: "corriente", numero: "01340000888889991234" },
        ],
      },
    };
    const llm = fakePaymentLLM({ referencia: "998877", legible: "parcial" });
    await handleIncoming(paymentMsg(), conCuentas, repo, new Date(), llm, undefined, undefined, notifier, inventory, "tienda-pagos-1", fakeMediaDownloader(), new InMemoryComprobantes());

    expect(notifier.sent[0].text).toContain("🏦 No se ve a cuál de sus cuentas llegó");
  });

  it("una referencia repetida dispara la señal de riesgo en el aviso a la dueña", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 100);
    const notifier = fakeNotifier();
    const comprobantes = new InMemoryComprobantes();
    // Ya existe un comprobante previo con la misma referencia en este negocio.
    await comprobantes.crear({ negocio: "tienda-pagos-1", referencia: "DUPLICADA" });

    await driveHastaEsperandoComprobante(repo, inventory, notifier);
    const llm = fakePaymentLLM({ banco: "nequi", referencia: "DUPLICADA", monto: 10000, legible: "completo" });

    await handleIncoming(
      paymentMsg(),
      tiendaConPagos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      notifier,
      inventory,
      "tienda-pagos-1",
      fakeMediaDownloader(),
      comprobantes,
    );

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].text).toMatch(/ya se usó|referencia/i);
    // T-63: la plantilla (aviso fuera de la ventana de 24h) también lleva la
    // alerta — en la prueba real llegó sin ella y la dueña no se enteraba.
    expect(notifier.sent[0].plantillaParams?.[2]).toMatch(/⚠️ REVISAR/);
    expect(notifier.sent[0].plantillaParams?.[2]).toMatch(/ya se usó|referencia/i);
  });

  it("un comprobante ilegible pide que lo reenvíen, sin avisar a la dueña", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();
    const comprobantes = new InMemoryComprobantes();
    await driveHastaEsperandoComprobante(repo, inventory, notifier);

    const llm = fakePaymentLLM({ legible: "ilegible" });
    const { messages } = await handleIncoming(
      paymentMsg(),
      tiendaConPagos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      notifier,
      inventory,
      "tienda-pagos-1",
      fakeMediaDownloader(),
      comprobantes,
    );

    expect(messages[0].text.toLowerCase()).toMatch(/no pude leer|reenv/);
    expect(notifier.sent).toHaveLength(0);
    expect(comprobantes.comprobantes).toHaveLength(0);
  });

  it("el SÍ de la dueña confirma el pedido sin volver a tocar el stock (handleOwnerApproval sin cambios)", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();
    const comprobantes = new InMemoryComprobantes();
    await driveHastaEsperandoComprobante(repo, inventory, notifier);
    const llm = fakePaymentLLM({ banco: "nequi", referencia: "OK-1", monto: 10000, legible: "completo" });
    await handleIncoming(
      paymentMsg(),
      tiendaConPagos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      notifier,
      inventory,
      "tienda-pagos-1",
      fakeMediaDownloader(),
      comprobantes,
    );
    const stockTrasComprobante = inventory.stock.get("tienda-pagos-1|harina");

    const ownerMsg: IncomingMessage = {
      channel: "whatsapp",
      businessSlug: "tienda-pagos",
      from: "573009998888",
      text: "sí",
      timestamp: new Date().toISOString(),
    };
    const { customerReply } = await handleOwnerApproval(ownerMsg, tiendaConPagos, repo);

    expect(repo.leads[0].stage).toBe("datos_completos");
    expect(repo.leads[0].state).toBe("pagado");
    expect(customerReply?.text.toLowerCase()).toMatch(/confirmad/);
    expect(inventory.stock.get("tienda-pagos-1|harina")).toBe(stockTrasComprobante); // no se tocó de nuevo
  });

  it("el NO de la dueña rechaza el pedido igual que antes de T-24", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-pagos-1", "harina", 10);
    const notifier = fakeNotifier();
    const comprobantes = new InMemoryComprobantes();
    await driveHastaEsperandoComprobante(repo, inventory, notifier);
    const llm = fakePaymentLLM({ banco: "nequi", referencia: "RECH-1", monto: 10000, legible: "completo" });
    await handleIncoming(
      paymentMsg(),
      tiendaConPagos,
      repo,
      new Date(),
      llm,
      undefined,
      undefined,
      notifier,
      inventory,
      "tienda-pagos-1",
      fakeMediaDownloader(),
      comprobantes,
    );

    const ownerMsg: IncomingMessage = {
      channel: "whatsapp",
      businessSlug: "tienda-pagos",
      from: "573009998888",
      text: "no",
      timestamp: new Date().toISOString(),
    };
    const { customerReply } = await handleOwnerApproval(ownerMsg, tiendaConPagos, repo);

    expect(repo.leads[0].stage).toBe("inicio");
    expect(repo.leads[0].state).toBe("perdido");
    expect(customerReply?.text.toLowerCase()).toMatch(/no pudimos confirmar/);
  });

  it("sin config.pagos.requiereComprobante, el flujo de antes de T-24 sigue exactamente igual", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-1", "harina", 10);
    const notifier = fakeNotifier();

    await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("Laura"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("2"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");
    const { messages } = await handleIncoming(msg("sí"), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-1");

    expect(messages[0].text).toContain("revisión"); // el texto de siempre, no el de pedir comprobante
    expect(notifier.sent).toHaveLength(1); // se avisó a la dueña de una, como siempre
    expect(notifier.sent[0].text).toContain("Responda SÍ");
  });
});

describe("handleIncoming — link de pago Wompi, Nivel 2 (T-24.5)", () => {
  const tiendaConWompi: BusinessConfig = {
    ...tiendaConNotify,
    slug: "tienda-wompi",
    pagos: { wompi: { enabled: true, redirectUrl: "https://ejemplo.com/gracias" } },
  };

  function fakePaymentGateway(): PaymentGateway & { requests: PaymentLinkRequest[] } {
    const requests: PaymentLinkRequest[] = [];
    return {
      requests,
      buildPaymentLink(request) {
        requests.push(request);
        return `https://checkout.wompi.co/p/?reference=${request.reference}`;
      },
    };
  }

  it("al confirmar, manda el link de pago y NO descuenta stock ni avisa a la dueña todavía", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-wompi-1", "harina", 10);
    const notifier = fakeNotifier();
    const gateway = fakePaymentGateway();

    await handleIncoming(msg("harina"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    await handleIncoming(msg("Laura"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    await handleIncoming(msg("2"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    await handleIncoming(msg("no, eso es todo"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    const { messages } = await handleIncoming(
      msg("sí"),
      tiendaConWompi,
      repo,
      new Date(),
      undefined,
      undefined,
      undefined,
      notifier,
      inventory,
      "tienda-wompi-1",
      undefined,
      undefined,
      gateway,
    );

    expect(messages[0].text).toContain("checkout.wompi.co");
    expect(notifier.sent).toHaveLength(0); // Nivel 2: sin intervención de la dueña
    expect(inventory.stock.get("tienda-wompi-1|harina")).toBe(10); // sin tocar todavía
    expect(gateway.requests[0]).toMatchObject({
      reference: repo.leads[0].id,
      amountInCents: 1000000, // 2 harinas x $5.000 = $10.000 -> 1.000.000 centavos
      currency: "COP",
      redirectUrl: "https://ejemplo.com/gracias",
    });
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
  });

  it("sin paymentGateway inyectado, config.pagos.wompi.enabled no tiene efecto (cae al SÍ/NO plano)", async () => {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda-wompi-1", "harina", 10);
    const notifier = fakeNotifier();

    await handleIncoming(msg("harina"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    await handleIncoming(msg("Laura"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    await handleIncoming(msg("2"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    await handleIncoming(msg("no, eso es todo"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");
    const { messages } = await handleIncoming(msg("sí"), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, notifier, inventory, "tienda-wompi-1");

    expect(messages[0].text).not.toContain("checkout.wompi.co");
    expect(notifier.sent).toHaveLength(1); // sin gateway, se comporta como si wompi no estuviera activo
  });
});

describe("handleWompiWebhookEvent — webhook ya verificado (T-24.5)", () => {
  async function leadEsperandoPago(): Promise<{ repo: InMemoryRepo; lead: Lead }> {
    const repo = new InMemoryRepo();
    await handleIncoming(msg("harina"), tiendaConNotify, repo);
    await handleIncoming(msg("Laura"), tiendaConNotify, repo);
    await handleIncoming(msg("2"), tiendaConNotify, repo);
    await handleIncoming(msg("no, eso es todo"), tiendaConNotify, repo);
    await handleIncoming(msg("sí"), tiendaConNotify, repo);
    return { repo, lead: repo.leads[0] };
  }

  it("APPROVED confirma el pedido y descuenta el stock, sin avisar a la dueña", async () => {
    const { repo, lead } = await leadEsperandoPago();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda", "harina", 10);

    const result = await handleWompiWebhookEvent(lead, tiendaConNotify, "APPROVED", repo, inventory, "tienda", new Date());

    expect(repo.leads[0].stage).toBe("datos_completos");
    expect(repo.leads[0].state).toBe("pagado");
    expect(result.customerMessage?.text.toLowerCase()).toContain("confirmado");
    expect(inventory.stock.get("tienda|harina")).toBe(8);
  });

  it("PENDING no hace nada — no descuenta stock ni confirma el pedido", async () => {
    const { repo, lead } = await leadEsperandoPago();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda", "harina", 10);

    const result = await handleWompiWebhookEvent(lead, tiendaConNotify, "PENDING", repo, inventory, "tienda", new Date());

    expect(result.customerMessage).toBeUndefined();
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(inventory.stock.get("tienda|harina")).toBe(10);
  });

  it("DECLINED avisa al cliente y vuelve al carrito, sin tocar el stock", async () => {
    const { repo, lead } = await leadEsperandoPago();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda", "harina", 10);

    const result = await handleWompiWebhookEvent(lead, tiendaConNotify, "DECLINED", repo, inventory, "tienda", new Date());

    expect(repo.leads[0].stage).toBe("carrito_abierto");
    expect(repo.leads[0].state).not.toBe("pagado");
    expect(result.customerMessage?.text.toLowerCase()).toMatch(/no se pudo procesar/);
    expect(inventory.stock.get("tienda|harina")).toBe(10); // nunca se tocó
  });

  it("ERROR y VOIDED se tratan igual que DECLINED", async () => {
    for (const estado of ["ERROR", "VOIDED"] as const) {
      const { repo, lead } = await leadEsperandoPago();
      const result = await handleWompiWebhookEvent(lead, tiendaConNotify, estado, repo, undefined, "tienda", new Date());
      expect(repo.leads[0].stage).toBe("carrito_abierto");
      expect(result.customerMessage?.text.toLowerCase()).toMatch(/no se pudo procesar/);
    }
  });

  it("idempotencia: un pedido ya confirmado ignora un segundo APPROVED (no descuenta stock dos veces)", async () => {
    const { repo, lead } = await leadEsperandoPago();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda", "harina", 10);

    await handleWompiWebhookEvent(lead, tiendaConNotify, "APPROVED", repo, inventory, "tienda", new Date());
    expect(inventory.stock.get("tienda|harina")).toBe(8);

    const result = await handleWompiWebhookEvent(repo.leads[0], tiendaConNotify, "APPROVED", repo, inventory, "tienda", new Date());

    expect(result.customerMessage).toBeUndefined();
    expect(inventory.stock.get("tienda|harina")).toBe(8); // no se descontó de nuevo
  });

  it("APPROVED sin stock suficiente NO confirma el pedido y avisa para resolverlo a mano", async () => {
    const { repo, lead } = await leadEsperandoPago();
    const inventory = new InMemoryInventory();
    await inventory.setStock("tienda", "harina", 1); // pidió 2, solo hay 1

    const result = await handleWompiWebhookEvent(lead, tiendaConNotify, "APPROVED", repo, inventory, "tienda", new Date());

    expect(repo.leads[0].stage).toBe("esperando_aprobacion"); // no se confirmó
    expect(repo.leads[0].state).not.toBe("pagado");
    expect(result.customerMessage?.text).toContain("Harina 1 Kg");
  });
});

describe("pedido como entidad propia (T-30)", () => {
  function pedidosEnMemoria() {
    const db = makeFakeSupabaseDb();
    return { db, pedidos: new SupabasePedidoRepository(db) };
  }

  function ownerMsg(text: string): IncomingMessage {
    return { channel: "whatsapp", businessSlug: "tienda", from: "573009998888", text, timestamp: new Date().toISOString() };
  }

  async function confirmarCarrito(
    business: BusinessConfig,
    repo: LeadRepository,
    pedidos: SupabasePedidoRepository,
    notifier = fakeNotifier(),
    extra: { gateway?: PaymentGateway } = {},
  ) {
    const pasos = ["harina", "Laura", "2", "no, eso es todo", "sí"];
    let ultimo;
    for (const texto of pasos) {
      ultimo = await handleIncoming(
        msg(texto), business, repo, new Date(), undefined, undefined, undefined, notifier,
        undefined, "neg-1", undefined, undefined, extra.gateway, pedidos,
      );
    }
    return { notifier, result: ultimo! };
  }

  it("al confirmar el carrito nace el pedido #1 'por_verificar', con los ítems copiados del catálogo", async () => {
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();

    const { notifier } = await confirmarCarrito(tiendaConNotify, repo, pedidos);

    expect(db.pedidos).toHaveLength(1);
    expect(db.pedidos[0]).toMatchObject({
      numero: 1,
      estado: "por_verificar",
      negocio_id: "neg-1",
      lead_id: repo.leads[0].id,
      contacto: "57300000000",
      cliente: "Laura",
      total: 10000,
      moneda: "COP",
    });
    expect(db.pedidos[0].items).toEqual([
      { serviceId: "harina", nombre: "Harina 1 Kg", cantidad: 2, precioUnitario: 5000 },
    ]);
    // La dueña ve el número: es a lo que va a referirse al aprobar (T-31).
    expect(notifier.sent[0].text).toContain("pedido #1 nuevo");
  });

  it("SÍ de la dueña pasa el pedido a 'aprobado' y el acuse menciona el número", async () => {
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();
    await confirmarCarrito(tiendaConNotify, repo, pedidos);

    const { ownerReply } = await handleOwnerApproval(ownerMsg("sí"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    expect(db.pedidos[0].estado).toBe("aprobado");
    expect(ownerReply.text).toContain("pedido #1 de Laura");
  });

  it("NO de la dueña pasa el pedido a 'rechazado'", async () => {
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();
    await confirmarCarrito(tiendaConNotify, repo, pedidos);

    await handleOwnerApproval(ownerMsg("no"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    expect(db.pedidos[0].estado).toBe("rechazado");
  });

  it("volver a pedir después de un pedido cerrado crea el pedido #2, no reusa el anterior", async () => {
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();
    await confirmarCarrito(tiendaConNotify, repo, pedidos);
    await handleOwnerApproval(ownerMsg("no"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    await confirmarCarrito(tiendaConNotify, repo, pedidos);

    expect(db.pedidos.map((p) => [p.numero, p.estado])).toEqual([
      [1, "rechazado"],
      [2, "por_verificar"],
    ]);
  });

  it("con comprobante: nace 'esperando_pago' y pasa a 'por_verificar' cuando llega la foto", async () => {
    const tiendaConPagos: BusinessConfig = {
      ...tiendaConNotify,
      pagos: { requiereComprobante: true },
    };
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();
    const notifier = fakeNotifier();
    await confirmarCarrito(tiendaConPagos, repo, pedidos, notifier);
    expect(db.pedidos[0].estado).toBe("esperando_pago");

    const llm: ILLMProvider = {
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
        return { banco: "nequi", referencia: "M1", monto: 10000, moneda: "COP", legible: "completo" as const };
      },
    };
    await handleIncoming(
      { ...msg(""), image: { mediaId: "m-1", mimeType: "image/jpeg" } },
      tiendaConPagos, repo, new Date(), llm, undefined, undefined, notifier, undefined, "neg-1",
      async () => ({ base64: "eA==", mimeType: "image/jpeg" }), undefined, undefined, pedidos,
    );

    expect(db.pedidos[0].estado).toBe("por_verificar");
    expect(notifier.sent.at(-1)?.text).toContain("pedido #1 nuevo");
  });

  it("Wompi: el pedido nace 'esperando_pago' y el webhook APPROVED lo aprueba", async () => {
    const tiendaConWompi: BusinessConfig = {
      ...tiendaConNotify,
      pagos: { wompi: { enabled: true } },
    };
    const gateway: PaymentGateway = { buildPaymentLink: () => "https://checkout.wompi.co/p/" };
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();
    await confirmarCarrito(tiendaConWompi, repo, pedidos, fakeNotifier(), { gateway });
    expect(db.pedidos[0].estado).toBe("esperando_pago");

    await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "APPROVED", repo, undefined, "neg-1", new Date(), pedidos);

    expect(db.pedidos[0].estado).toBe("aprobado");
  });

  it("Wompi DECLINED rechaza ESTE pedido (el carrito sigue vivo para reintentar)", async () => {
    const tiendaConWompi: BusinessConfig = {
      ...tiendaConNotify,
      pagos: { wompi: { enabled: true } },
    };
    const gateway: PaymentGateway = { buildPaymentLink: () => "https://checkout.wompi.co/p/" };
    const repo = new InMemoryRepo();
    const { db, pedidos } = pedidosEnMemoria();
    await confirmarCarrito(tiendaConWompi, repo, pedidos, fakeNotifier(), { gateway });

    await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "DECLINED", repo, undefined, "neg-1", new Date(), pedidos);

    expect(db.pedidos[0].estado).toBe("rechazado");
    expect(repo.leads[0].stage).toBe("carrito_abierto");
  });

  it("si la tabla de pedidos falla, la conversación sigue igual que antes de T-30 (aviso sin número)", async () => {
    const repo = new InMemoryRepo();
    const roto = {
      crear: async () => {
        throw new Error('relation "pedidos" does not exist');
      },
      actualizarEstado: async () => {},
      abiertoDeLead: async () => null,
    } as unknown as SupabasePedidoRepository;

    const { notifier } = await confirmarCarrito(tiendaConNotify, repo, roto);

    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(notifier.sent[0].text).toContain("pedido nuevo, esperando su aprobación");
  });
});

describe("aprobación por pedido, sin FIFO (T-31)", () => {
  function ownerMsg(text: string, botonId?: string): IncomingMessage {
    return { channel: "whatsapp", businessSlug: "tienda", from: "573009998888", text, timestamp: new Date().toISOString(), botonId };
  }

  function cliente(from: string) {
    return (text: string): IncomingMessage => ({
      channel: "mock",
      businessSlug: "tienda",
      from,
      text,
      timestamp: new Date().toISOString(),
    });
  }

  async function dosPedidos() {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const notifier = fakeNotifier();
    for (const [from, nombre] of [["57300000000", "Laura"], ["57300000001", "Carlos"]] as const) {
      const m = cliente(from);
      for (const texto of ["harina", nombre, "2", "no, eso es todo", "sí"]) {
        await handleIncoming(m(texto), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier,
          undefined, "neg-1", undefined, undefined, undefined, pedidos);
      }
    }
    return { repo, db, pedidos, notifier };
  }

  it("T-64: rechazar un pedido viejo del mismo cliente no rompe el pedido nuevo en curso", async () => {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const notifier = fakeNotifier();
    const m = cliente("57300000000");
    const pedir = async () => {
      for (const texto of ["harina", "Carlos", "1", "no, eso es todo", "sí"]) {
        await handleIncoming(m(texto), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier,
          undefined, "neg-1", undefined, undefined, undefined, pedidos);
      }
    };
    await pedir(); // #1, queda sin decidir
    // El cliente empieza de nuevo (como en la prueba real) y hace el #2.
    repo.leads[0] = { ...repo.leads[0], stage: "inicio", state: "nuevo", items: undefined, serviceId: undefined, name: undefined };
    await pedir(); // #2, en curso
    expect(db.pedidos.map((p) => p.numero)).toEqual([1, 2]);

    const rechazo = await handleOwnerApproval(
      ownerMsg("Rechazar", `rechazar:${db.pedidos[0].id}`), tiendaConNotify, repo, new Date(), pedidos, "neg-1",
    );
    expect(rechazo.customerReply?.text).toMatch(/^Pedido #1: /);
    expect(repo.leads[0].stage).toBe("esperando_aprobacion"); // la conversación sigue siendo del #2

    const aprobacion = await handleOwnerApproval(
      ownerMsg("Aprobar", `aprobar:${db.pedidos[1].id}`), tiendaConNotify, repo, new Date(), pedidos, "neg-1",
    );
    expect(aprobacion.customerReply?.text).toMatch(/^Pedido #2/);
    expect(db.pedidos[1].estado).toBe("aprobado");
    expect(db.pedidos[0].estado).toBe("rechazado");
  });

  it("el aviso trae botones Aprobar/Rechazar con el id del pedido y la instrucción escrita", async () => {
    const { db, notifier } = await dosPedidos();

    expect(notifier.sent[0].botones).toEqual([
      { id: `aprobar:${db.pedidos[0].id}`, titulo: "Aprobar #1" },
      { id: `rechazar:${db.pedidos[0].id}`, titulo: "Rechazar #1" },
    ]);
    expect(notifier.sent[1].text).toContain("SÍ 2 / NO 2");
    // La plantilla de respaldo también lleva el número.
    expect(notifier.sent[1].plantillaParams?.[2]).toMatch(/^#2 · /);
  });

  it("tocar 'Aprobar #2' aprueba el #2 y deja el #1 esperando", async () => {
    const { repo, db, pedidos } = await dosPedidos();

    const { ownerReply, customerReply } = await handleOwnerApproval(
      ownerMsg("Aprobar #2", `aprobar:${db.pedidos[1].id}`), tiendaConNotify, repo, new Date(), pedidos, "neg-1",
    );

    expect(ownerReply.text).toContain("pedido #2 de Carlos");
    expect(customerReply?.to).toBe("57300000001");
    expect(db.pedidos.map((p) => p.estado)).toEqual(["por_verificar", "aprobado"]);
    expect(repo.leads.find((l) => l.contact === "57300000000")?.stage).toBe("esperando_aprobacion");
  });

  it("'SÍ 2' escrito aprueba el #2", async () => {
    const { repo, db, pedidos } = await dosPedidos();

    await handleOwnerApproval(ownerMsg("sí 2"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    expect(db.pedidos.map((p) => p.estado)).toEqual(["por_verificar", "aprobado"]);
  });

  it("un SÍ suelto con dos pendientes no aprueba nada y muestra la lista", async () => {
    const { repo, db, pedidos } = await dosPedidos();

    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("sí"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    expect(ownerReply.text).toContain("#1 Laura");
    expect(ownerReply.text).toContain("#2 Carlos");
    expect(customerReply).toBeUndefined();
    expect(db.pedidos.map((p) => p.estado)).toEqual(["por_verificar", "por_verificar"]);
  });

  it("el botón de un pedido ya rechazado no lo reabre", async () => {
    const { repo, db, pedidos } = await dosPedidos();
    await handleOwnerApproval(ownerMsg("no 1"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    const { ownerReply, customerReply } = await handleOwnerApproval(
      ownerMsg("Aprobar #1", `aprobar:${db.pedidos[0].id}`), tiendaConNotify, repo, new Date(), pedidos, "neg-1",
    );

    expect(ownerReply.text).toContain("ya estaba rechazado");
    expect(customerReply).toBeUndefined();
    expect(db.pedidos[0].estado).toBe("rechazado");
  });

  it("un número que no existe no aprueba nada", async () => {
    const { repo, db, pedidos } = await dosPedidos();

    const { ownerReply } = await handleOwnerApproval(ownerMsg("sí 99"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    expect(ownerReply.text).toContain("No encontré el pedido #99");
    expect(db.pedidos.every((p) => p.estado === "por_verificar")).toBe(true);
  });

  it("el comprobante queda vinculado al pedido y toma la decisión de la dueña", async () => {
    const tiendaConPagos: BusinessConfig = { ...tiendaConNotify, pagos: { requiereComprobante: true } };
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const { SupabaseComprobanteRepository } = await import("@/core/storage/adapters/supabase/comprobantes");
    const comprobantes = new SupabaseComprobanteRepository(db);
    const notifier = fakeNotifier();
    const m = cliente("57300000000");
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(m(texto), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier,
        undefined, "neg-1", undefined, undefined, undefined, pedidos);
    }
    const llm: ILLMProvider = {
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
        return { banco: "nequi", referencia: "M1", monto: 10000, moneda: "COP", legible: "completo" as const };
      },
    };
    await handleIncoming(
      { ...m(""), image: { mediaId: "m-1", mimeType: "image/jpeg" } },
      tiendaConPagos, repo, new Date(), llm, undefined, undefined, notifier, undefined, "neg-1",
      async () => ({ base64: "eA==", mimeType: "image/jpeg" }), comprobantes, undefined, pedidos,
    );

    expect(db.pedidos[0].comprobante_id).toBe(db.comprobantes[0].id);
    expect(notifier.sent.at(-1)?.text).toContain("revise en la app de su banco");

    await handleOwnerApproval(ownerMsg("sí 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1", comprobantes);

    expect(db.pedidos[0].estado).toBe("aprobado");
    expect(db.comprobantes[0].estado).toBe("aprobado");
  });
});

describe("devolver el stock de un pedido que no se concretó (T-32)", () => {
  function ownerMsg(text: string): IncomingMessage {
    return { channel: "whatsapp", businessSlug: "tienda", from: "573009998888", text, timestamp: new Date().toISOString() };
  }

  async function confirmar(
    business: BusinessConfig,
    repo: InMemoryRepo,
    inventory: InMemoryInventory,
    pedidos: SupabasePedidoRepository | undefined,
    when: Date,
    from = "57300000000",
    extra: { gateway?: PaymentGateway } = {},
  ) {
    const m = (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "tienda", from, text, timestamp: when.toISOString() });
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(m(texto), business, repo, when, undefined, undefined, undefined, fakeNotifier(),
        inventory, "neg-1", undefined, undefined, extra.gateway, pedidos);
    }
  }

  async function base() {
    const repo = new InMemoryRepo();
    const inventory = new InMemoryInventory();
    await inventory.setStock("neg-1", "harina", 10);
    const db = makeFakeSupabaseDb();
    return { repo, inventory, db, pedidos: new SupabasePedidoRepository(db) };
  }

  it("cuando la dueña rechaza, las unidades vuelven al stock", async () => {
    const { repo, inventory, db, pedidos } = await base();
    await confirmar(tiendaConNotify, repo, inventory, pedidos, new Date());
    expect(inventory.stock.get("neg-1|harina")).toBe(8);
    expect(db.pedidos[0].stock_reservado).toBe(true);

    await handleOwnerApproval(ownerMsg("no 1"), tiendaConNotify, repo, new Date(), pedidos, "neg-1", undefined, inventory);

    expect(inventory.stock.get("neg-1|harina")).toBe(10);
  });

  it("aprobar no devuelve nada", async () => {
    const { repo, inventory, pedidos } = await base();
    await confirmar(tiendaConNotify, repo, inventory, pedidos, new Date());

    await handleOwnerApproval(ownerMsg("sí 1"), tiendaConNotify, repo, new Date(), pedidos, "neg-1", undefined, inventory);

    expect(inventory.stock.get("neg-1|harina")).toBe(8);
  });

  it("un pedido de Wompi rechazado no devuelve lo que nunca se descontó", async () => {
    const { repo, inventory, db, pedidos } = await base();
    const tiendaConWompi: BusinessConfig = { ...tiendaConNotify, pagos: { wompi: { enabled: true } } };
    const gateway: PaymentGateway = { buildPaymentLink: () => "https://checkout.wompi.co/p/" };
    await confirmar(tiendaConWompi, repo, inventory, pedidos, new Date(), "57300000000", { gateway });
    expect(db.pedidos[0].stock_reservado).toBe(false);

    await handleOwnerApproval(ownerMsg("no 1"), tiendaConWompi, repo, new Date(), pedidos, "neg-1", undefined, inventory);

    expect(inventory.stock.get("neg-1|harina")).toBe(10);
  });

  it("sin tabla de pedidos, el rechazo devuelve el carrito del lead", async () => {
    const { repo, inventory } = await base();
    await confirmar(tiendaConNotify, repo, inventory, undefined, new Date());
    expect(inventory.stock.get("neg-1|harina")).toBe(8);

    await handleOwnerApproval(ownerMsg("no"), tiendaConNotify, repo, new Date(), undefined, "neg-1", undefined, inventory);

    expect(inventory.stock.get("neg-1|harina")).toBe(10);
  });

  it("un pedido sin pago vence a las 24h: vuelve el stock y el cliente arranca de cero", async () => {
    const { repo, inventory, db, pedidos } = await base();
    const tiendaConPagos: BusinessConfig = { ...tiendaConNotify, pagos: { requiereComprobante: true } };
    const t0 = new Date("2026-10-10T12:00:00.000Z");
    await confirmar(tiendaConPagos, repo, inventory, pedidos, t0);
    // El fake fecha el pedido con la hora REAL (como la base); se fija a t0
    // para que el test no dependa de a qué hora del día corre.
    db.pedidos[0].created_at = t0.toISOString();
    expect(db.pedidos[0].estado).toBe("esperando_pago");
    expect(inventory.stock.get("neg-1|harina")).toBe(8);

    const despues = new Date("2026-10-11T13:00:00.000Z");
    await handleIncoming(
      { channel: "mock", businessSlug: "tienda", from: "57300000000", text: "hola", timestamp: despues.toISOString() },
      tiendaConPagos, repo, despues, undefined, undefined, undefined, fakeNotifier(), inventory, "neg-1",
      undefined, undefined, undefined, pedidos,
    );

    expect(db.pedidos[0].estado).toBe("vencido");
    expect(inventory.stock.get("neg-1|harina")).toBe(10);
    expect(repo.leads[0].stage).not.toBe("esperando_aprobacion");
    expect(repo.leads[0].items).toBeUndefined();
  });

  it("un pedido con comprobante NO vence solo, aunque pase el día", async () => {
    const { repo, inventory, db, pedidos } = await base();
    const t0 = new Date("2026-10-10T12:00:00.000Z");
    await confirmar(tiendaConNotify, repo, inventory, pedidos, t0); // sin comprobante requerido → por_verificar
    expect(db.pedidos[0].estado).toBe("por_verificar");

    const despues = new Date("2026-10-12T12:00:00.000Z");
    await handleIncoming(
      { channel: "mock", businessSlug: "tienda", from: "57300000000", text: "hola?", timestamp: despues.toISOString() },
      tiendaConNotify, repo, despues, undefined, undefined, undefined, fakeNotifier(), inventory, "neg-1",
      undefined, undefined, undefined, pedidos,
    );

    expect(db.pedidos[0].estado).toBe("por_verificar");
    expect(inventory.stock.get("neg-1|harina")).toBe(8);
  });

  it("un 'SÍ' suelto ignora (y vence) el pedido abandonado y aprueba el único vigente", async () => {
    const { repo, inventory, db, pedidos } = await base();
    const tiendaConPagos: BusinessConfig = { ...tiendaConNotify, pagos: { requiereComprobante: true } };
    const ahora = new Date();
    await confirmar(tiendaConPagos, repo, inventory, pedidos, ahora, "57300000000");
    await confirmar(tiendaConPagos, repo, inventory, pedidos, ahora, "57300000001");
    expect(inventory.stock.get("neg-1|harina")).toBe(6);
    // El #1 lo hizo alguien que nunca pagó, hace dos días.
    db.pedidos[0].created_at = new Date(ahora.getTime() - 48 * 3_600_000).toISOString();

    const { ownerReply } = await handleOwnerApproval(
      ownerMsg("sí"), tiendaConPagos, repo, ahora, pedidos, "neg-1", undefined, inventory,
    );

    expect(db.pedidos.map((p) => p.estado)).toEqual(["vencido", "aprobado"]);
    expect(ownerReply.text).toContain("pedido #2");
    expect(inventory.stock.get("neg-1|harina")).toBe(8); // volvieron las 2 del #1
  });
});

describe("datos de pago para el cliente (T-33)", () => {
  async function confirmar(business: BusinessConfig) {
    const repo = new InMemoryRepo();
    let ultimo;
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      ultimo = await handleIncoming(msg(texto), business, repo, new Date(), undefined, undefined, undefined, fakeNotifier());
    }
    return ultimo!;
  }

  it("al pedir el comprobante, le da al cliente el Nequi, la llave Bre-B y el titular", async () => {
    const { messages } = await confirmar({
      ...tiendaConNotify,
      pagos: { requiereComprobante: true, datosPago: { nequi: "300 000 0000", llaveBreB: "@tienda", titular: "Tienda Test" } },
    });

    expect(messages[0].text).toContain("Nequi: 300 000 0000");
    expect(messages[0].text).toContain("Llave Bre-B: @tienda");
    expect(messages[0].text).toContain("A nombre de: Tienda Test");
    expect(messages[0].text).toContain("comprobante");
  });

  it("un mensaje propio sin {{datosPago}} igual recibe los datos al final", async () => {
    const { messages } = await confirmar({
      ...tiendaConNotify,
      messages: { ...tiendaConNotify.messages, pedirComprobante: "Mandá el comprobante, {{nombre}}" },
      pagos: { requiereComprobante: true, datosPago: { nequi: "3000000000" } },
    });

    expect(messages[0].text).toContain("Mandá el comprobante, Laura");
    expect(messages[0].text).toContain("Nequi: 3000000000");
  });

  it("T-45: con varias cuentas le da todas, y el QR como imagen aparte", async () => {
    const { messages } = await confirmar({
      ...tiendaConNotify,
      pagos: {
        requiereComprobante: true,
        cuentas: [
          { entidad: "Nequi", tipo: "billetera", numero: "300 000 0000", titular: "Laura Pérez" },
          { entidad: "Bancolombia", tipo: "ahorros", numero: "123-456789-01", titular: "Laura Pérez" },
        ],
        qrUrl: "https://x.supabase.co/storage/v1/object/public/pagos-qr/n/qr.png",
      },
    });

    expect(messages[0].text).toContain("*Bancolombia*\nCuenta de ahorros: 123-456789-01");
    expect(messages[0].text).toContain("Celular: 300 000 0000");
    expect(messages[1].imagenUrl).toBe("https://x.supabase.co/storage/v1/object/public/pagos-qr/n/qr.png");
  });

  it("sin datos de pago cargados, el mensaje queda como antes", async () => {
    const { messages } = await confirmar({ ...tiendaConNotify, pagos: { requiereComprobante: true } });

    expect(messages[0].text).toContain("haga el pago y envíenos la foto del comprobante");
  });
});

describe("Wompi: referencia por pedido, monto y aviso a la dueña (T-34)", () => {
  const tiendaConWompi: BusinessConfig = { ...tiendaConNotify, pagos: { wompi: { enabled: true } } };

  async function pedidoWompi() {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const requests: PaymentLinkRequest[] = [];
    const gateway: PaymentGateway = {
      buildPaymentLink(r) {
        requests.push(r);
        return "https://checkout.wompi.co/p/";
      },
    };
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(msg(texto), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, fakeNotifier(),
        undefined, "neg-1", undefined, undefined, gateway, pedidos);
    }
    const pedido = (await pedidos.obtener(db.pedidos[0].id))!;
    return { repo, db, pedidos, requests, pedido };
  }

  it("el link de pago usa el id del PEDIDO como referencia, no el del lead", async () => {
    const { requests, db, repo } = await pedidoWompi();
    expect(requests[0].reference).toBe(db.pedidos[0].id);
    expect(requests[0].reference).not.toBe(repo.leads[0].id);
  });

  it("APPROVED con el monto correcto confirma y le avisa a la dueña que hay que prepararlo", async () => {
    const { repo, db, pedidos, pedido } = await pedidoWompi();

    const result = await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "APPROVED", repo, undefined, "neg-1",
      new Date(), pedidos, { pedido, montoEnCentavos: 1_000_000 });

    expect(db.pedidos[0].estado).toBe("aprobado");
    expect(result.ownerMessage?.to).toBe("573009998888");
    expect(result.ownerMessage?.text).toContain("pedido #1 de Laura pagado con Wompi");
    expect(result.ownerMessage?.text).toContain("Ya puede prepararlo");
  });

  it("APPROVED por un monto distinto NO confirma y alerta a la dueña", async () => {
    const { repo, db, pedidos, pedido } = await pedidoWompi();

    const result = await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "APPROVED", repo, undefined, "neg-1",
      new Date(), pedidos, { pedido, montoEnCentavos: 500_000 });

    expect(db.pedidos[0].estado).toBe("esperando_pago");
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(result.ownerMessage?.text).toContain("No lo confirmé");
    expect(result.customerMessage?.text).toContain("monto distinto");
  });

  it("un pago que llega para un pedido ya rechazado no lo revive: alerta para devolverlo", async () => {
    const { repo, db, pedidos } = await pedidoWompi();
    await pedidos.actualizarEstado(db.pedidos[0].id, "rechazado");
    const rechazado = await pedidos.obtener(db.pedidos[0].id);

    const result = await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "APPROVED", repo, undefined, "neg-1",
      new Date(), pedidos, { pedido: rechazado, montoEnCentavos: 1_000_000 });

    expect(db.pedidos[0].estado).toBe("rechazado");
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
    expect(result.ownerMessage?.text).toContain("ya estaba rechazado");
    expect(result.customerMessage).toBeUndefined();
  });

  it("si no hay stock cuando llega el pago, también le avisa a la dueña", async () => {
    const { repo, pedidos, pedido } = await pedidoWompi();
    const inventory = new InMemoryInventory();
    await inventory.setStock("neg-1", "harina", 1);

    const result = await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "APPROVED", repo, inventory, "neg-1",
      new Date(), pedidos, { pedido, montoEnCentavos: 1_000_000 });

    expect(result.ownerMessage?.text).toContain("no hay stock de: Harina 1 Kg");
  });
});

describe("pedido a domicilio con dirección (T-36)", () => {
  const restaurante: BusinessConfig = {
    ...tiendaConNotify,
    pedidos: { enabled: true, pregunta: "¿Domicilio o recoger?", opciones: ["Domicilio", "Recoger en el local"] },
    personas: { whatsapp: { name: "Isabella", tone: "cálida", language: "español colombiano" } },
  };

  it("motor guiado: el pedido guarda modalidad y dirección, y el aviso a la dueña muestra la dirección", async () => {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const notifier = fakeNotifier();
    const guiado: BusinessConfig = { ...restaurante, ai: { enabled: false } };
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "domicilio", "Calle 10 # 5-20, Centro", "sí"]) {
      await handleIncoming(msg(texto), guiado, repo, new Date(), undefined, undefined, undefined, notifier,
        undefined, "neg-1", undefined, undefined, undefined, pedidos);
    }

    expect(db.pedidos[0]).toMatchObject({ modalidad: "Domicilio", direccion: "Calle 10 # 5-20, Centro" });
    expect(notifier.sent[0].text).toContain("Dirección: Calle 10 # 5-20, Centro");
  });

  it("modo agente: no confirma un pedido a domicilio sin dirección", async () => {
    const repo = new InMemoryRepo();
    const sessionRepo = new SessionMemoryRepository();
    let turno = 0;
    const llm: ILLMProvider = {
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
        turno++;
        if (turno === 1) {
          return {
            respuesta: "¿A qué dirección?",
            acciones: [
              { tipo: "elegir_servicio", servicioId: "harina" },
              { tipo: "guardar_nombre", nombre: "Laura" },
              { tipo: "guardar_cantidad", servicioId: "harina", cantidad: 2 },
              { tipo: "guardar_modalidad", modalidad: "Domicilio" },
              { tipo: "confirmar" },
            ],
          };
        }
        return {
          respuesta: "Quedó en revisión",
          acciones: [{ tipo: "guardar_direccion", direccion: "Calle 10 # 5-20" }, { tipo: "confirmar" }],
        };
      },
    };

    await handleIncoming(msg("quiero 2 harinas a domicilio, soy Laura"), restaurante, repo, new Date(), llm, sessionRepo);
    expect(repo.leads[0].stage).not.toBe("esperando_aprobacion");
    expect(repo.leads[0].entrega).toBe("Domicilio");

    await handleIncoming(msg("Calle 10 # 5-20"), restaurante, repo, new Date(), llm, sessionRepo);
    expect(repo.leads[0].direccion).toBe("Calle 10 # 5-20");
    // T-48: con la dirección se muestra el resumen; el sí lo manda a la dueña.
    expect(repo.leads[0].stage).toBe("esperando_confirmacion");
    await handleIncoming(msg("sí"), restaurante, repo, new Date(), llm, sessionRepo);
    expect(repo.leads[0].stage).toBe("esperando_aprobacion");
  });
});

describe("código de retiro (T-37)", () => {
  function ownerMsg(text: string): IncomingMessage {
    return { channel: "whatsapp", businessSlug: "tienda", from: "573009998888", text, timestamp: new Date().toISOString() };
  }

  async function pedidoConfirmado(business: BusinessConfig = tiendaConNotify) {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(msg(texto), business, repo, new Date(), undefined, undefined, undefined, fakeNotifier(),
        undefined, "neg-1", undefined, undefined, undefined, pedidos);
    }
    return { repo, db, pedidos };
  }

  it("al aprobar, el cliente recibe número y código, y el código queda guardado en el pedido", async () => {
    const { repo, db, pedidos } = await pedidoConfirmado();

    const { ownerReply, customerReply } = await handleOwnerApproval(ownerMsg("sí 1"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    const codigo = db.pedidos[0].codigo_retiro;
    expect(codigo).toMatch(/^\d{4}$/);
    expect(customerReply?.text).toContain(`Su pedido #1 · código de retiro: ${codigo}`);
    expect(ownerReply.text).toContain(`Código de retiro: ${codigo}`);
  });

  it("rechazar nunca genera código", async () => {
    const { repo, db, pedidos } = await pedidoConfirmado();

    const { customerReply } = await handleOwnerApproval(ownerMsg("no 1"), tiendaConNotify, repo, new Date(), pedidos, "neg-1");

    expect(db.pedidos[0].codigo_retiro).toBeNull();
    expect(customerReply?.text).not.toContain("código");
  });

  it("un pedido pendiente (sin aprobar) no tiene código: el pantallazo solo no alcanza", async () => {
    const { db } = await pedidoConfirmado();
    expect(db.pedidos[0].estado).toBe("por_verificar");
    expect(db.pedidos[0].codigo_retiro).toBeNull();
  });

  it("Wompi aprobado también entrega el código", async () => {
    const tiendaConWompi: BusinessConfig = { ...tiendaConNotify, pagos: { wompi: { enabled: true } } };
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const gateway: PaymentGateway = { buildPaymentLink: () => "https://checkout.wompi.co/p/" };
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(msg(texto), tiendaConWompi, repo, new Date(), undefined, undefined, undefined, fakeNotifier(),
        undefined, "neg-1", undefined, undefined, gateway, pedidos);
    }
    const pedido = await pedidos.obtener(db.pedidos[0].id);

    const result = await handleWompiWebhookEvent(repo.leads[0], tiendaConWompi, "APPROVED", repo, undefined, "neg-1",
      new Date(), pedidos, { pedido, montoEnCentavos: 1_000_000 });

    expect(result.customerMessage?.text).toContain(`código de retiro: ${db.pedidos[0].codigo_retiro}`);
  });
});

describe("foto del comprobante (T-38b)", () => {
  it("al recibir el comprobante, guarda la foto junto al registro", async () => {
    const tiendaConPagos: BusinessConfig = { ...tiendaConNotify, pagos: { requiereComprobante: true } };
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const { SupabaseComprobanteRepository } = await import("@/core/storage/adapters/supabase/comprobantes");
    const comprobantes = new SupabaseComprobanteRepository(db);
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(msg(texto), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, fakeNotifier(), undefined, "neg-1");
    }
    const llm: ILLMProvider = {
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
        return { banco: "nequi", referencia: "M9", monto: 10000, moneda: "COP", legible: "completo" as const };
      },
    };

    await handleIncoming(
      { ...msg(""), image: { mediaId: "m-1", mimeType: "image/jpeg" } },
      tiendaConPagos, repo, new Date(), llm, undefined, undefined, fakeNotifier(), undefined, "neg-1",
      async () => ({ base64: "UkVDSUJP", mimeType: "image/jpeg" }), comprobantes,
    );

    expect(db.comprobantes[0].imagen_path).toBe(`neg-1/${db.comprobantes[0].id}.jpeg`);
  });
});

describe("modo de aviso 'solo resumen' (T-39)", () => {
  const conResumen: BusinessConfig = { ...tiendaConNotify, avisos: { modo: "resumen", cadaMinutos: 10 } };

  function cliente(from: string) {
    return (text: string): IncomingMessage => ({ channel: "mock", businessSlug: "tienda", from, text, timestamp: new Date().toISOString() });
  }

  it("10 pedidos seguidos: la dueña recibe UN solo resumen, no 10 avisos", async () => {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const notifier = fakeNotifier();
    for (let i = 0; i < 10; i++) {
      const m = cliente(`5730000000${i}`);
      for (const texto of ["harina", `Cliente ${i}`, "1", "no, eso es todo", "sí"]) {
        await handleIncoming(m(texto), conResumen, repo, new Date(), undefined, undefined, undefined, notifier,
          undefined, "neg-1", undefined, undefined, undefined, pedidos);
      }
    }

    expect(db.pedidos).toHaveLength(10);
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].text).toContain("tiene 1 pedido por verificar");
    expect(notifier.sent[0].botones).toBeUndefined();
  });

  it("un comprobante con señal de riesgo alta avisa en el acto, aunque esté en modo resumen", async () => {
    const conPagos: BusinessConfig = { ...conResumen, pagos: { requiereComprobante: true, telefonoDestino: "3001112233" } };
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const notifier = fakeNotifier();
    await pedidos.reclamarAvisoResumen("neg-1", 10); // ya se mandó un resumen hace un instante
    const m = cliente("57300000000");
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(m(texto), conPagos, repo, new Date(), undefined, undefined, undefined, notifier,
        undefined, "neg-1", undefined, undefined, undefined, pedidos);
    }
    const llm: ILLMProvider = {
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
        // Pagado a OTRO número: señal "destino no coincide", nivel alta.
        return { banco: "nequi", referencia: "M1", monto: 10000, moneda: "COP", telefonoDestino: "3119990000", legible: "completo" as const };
      },
    };

    await handleIncoming(
      { ...m(""), image: { mediaId: "m-1", mimeType: "image/jpeg" } },
      conPagos, repo, new Date(), llm, undefined, undefined, notifier, undefined, "neg-1",
      async () => ({ base64: "eA==", mimeType: "image/jpeg" }),
      new (await import("@/core/storage/adapters/supabase/comprobantes")).SupabaseComprobanteRepository(db),
      undefined, pedidos,
    );

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].text).toContain("pedido #1 nuevo");
    expect(notifier.sent[0].botones).toHaveLength(2);
  });

  it("en modo 'cada pedido' (default) no cambia nada", async () => {
    const repo = new InMemoryRepo();
    const pedidos = new SupabasePedidoRepository(makeFakeSupabaseDb());
    const notifier = fakeNotifier();
    for (let i = 0; i < 2; i++) {
      const m = cliente(`5730000000${i}`);
      for (const texto of ["harina", `Cliente ${i}`, "1", "no, eso es todo", "sí"]) {
        await handleIncoming(m(texto), tiendaConNotify, repo, new Date(), undefined, undefined, undefined, notifier,
          undefined, "neg-1", undefined, undefined, undefined, pedidos);
      }
    }
    expect(notifier.sent).toHaveLength(2);
  });
});

describe("handleIncoming — notas de voz (T-46)", () => {
  function audioMsg(): IncomingMessage {
    return { ...msg(""), audio: { mediaId: "audio-1", mimeType: "audio/ogg; codecs=opus" } };
  }

  function fakeLLM(transcripcion: string | null): ILLMProvider {
    return {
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
      async transcribeAudio() {
        return transcripcion;
      },
    };
  }

  const audio = { base64: "T2dnUw==", mimeType: "audio/ogg" };

  it("transcribe el audio y responde como si el cliente lo hubiera escrito", async () => {
    const repo = new InMemoryRepo();
    const tipos: (string | undefined)[] = [];
    const { messages } = await handleIncoming(
      audioMsg(),
      config,
      repo,
      new Date(),
      fakeLLM("hola, quiero una limpieza facial"),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async (_id, tipo) => {
        tipos.push(tipo);
        return audio;
      },
    );
    expect(tipos).toEqual(["audio"]);
    expect(messages[0].text).toContain("Limpieza facial");
    expect(repo.leads[0].serviceId).toBe("limpieza-facial");
  });

  it("si no se entiende el audio, le pide que lo escriba y no toca el lead", async () => {
    const repo = new InMemoryRepo();
    const { messages } = await handleIncoming(
      audioMsg(),
      config,
      repo,
      new Date(),
      fakeLLM(null),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => audio,
    );
    expect(messages).toEqual([{ to: "57300000000", text: FALLBACK_AUDIO }]);
    expect(repo.leads).toHaveLength(0);
  });

  it("sin descargador (o sin IA) también le pide que lo escriba", async () => {
    const { messages } = await handleIncoming(audioMsg(), config, new InMemoryRepo());
    expect(messages[0].text).toBe(FALLBACK_AUDIO);
  });
});

describe("pagó de menos: pedir el resto (T-66)", () => {
  const tiendaConPagos: BusinessConfig = { ...tiendaConNotify, pagos: { requiereComprobante: true } };

  function ownerMsg(text: string, botonId?: string): IncomingMessage {
    return { channel: "whatsapp", businessSlug: "tienda", from: "573009998888", text, timestamp: new Date().toISOString(), botonId };
  }

  function llmQueLee(monto: number, referencia: string): ILLMProvider {
    return {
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
        return { banco: "nequi", referencia, monto, moneda: "COP", legible: "completo" as const };
      },
    };
  }

  async function pedidoConfirmado() {
    const repo = new InMemoryRepo();
    const db = makeFakeSupabaseDb();
    const pedidos = new SupabasePedidoRepository(db);
    const notifier = fakeNotifier();
    for (const texto of ["harina", "Laura", "2", "no, eso es todo", "sí"]) {
      await handleIncoming(msg(texto), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier,
        undefined, "neg-1", undefined, undefined, undefined, pedidos);
    }
    const mandarComprobante = (monto: number, referencia: string) =>
      handleIncoming(
        { ...msg(""), image: { mediaId: `m-${referencia}`, mimeType: "image/jpeg" } },
        tiendaConPagos, repo, new Date(), llmQueLee(monto, referencia), undefined, undefined, notifier, undefined, "neg-1",
        async () => ({ base64: "eA==", mimeType: "image/jpeg" }), undefined, undefined, pedidos,
      );
    return { repo, db, pedidos, notifier, mandarComprobante };
  }

  it("un comprobante de menos guarda lo pagado y le ofrece a la dueña un tercer botón", async () => {
    const { db, notifier, mandarComprobante } = await pedidoConfirmado();

    await mandarComprobante(3000, "M1"); // el pedido es de 10000

    expect(db.pedidos[0].monto_pagado).toBe(3000);
    const aviso = notifier.sent.at(-1)!;
    expect(aviso.botones?.map((b) => b.id)).toEqual([
      `aprobar:${db.pedidos[0].id}`,
      `rechazar:${db.pedidos[0].id}`,
      `resto:${db.pedidos[0].id}`,
    ]);
    expect(aviso.text).toContain("RESTO 1");
    // La plantilla no tiene tercer botón: la opción va escrita.
    expect(aviso.plantillaParams?.[2]).toContain("RESTO 1");
  });

  it("con el pago completo no aparece 'Pedir resto'", async () => {
    const { notifier, mandarComprobante } = await pedidoConfirmado();

    await mandarComprobante(10000, "M1");

    expect(notifier.sent.at(-1)!.botones).toHaveLength(2);
  });

  it("Pedir resto: el pedido vuelve a esperar el pago, el cliente sabe cuánto falta, y el segundo comprobante se suma", async () => {
    const { repo, db, pedidos, notifier, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(3000, "M1");

    const resto = await handleOwnerApproval(
      ownerMsg("Pedir resto #1", `resto:${db.pedidos[0].id}`), tiendaConPagos, repo, new Date(), pedidos, "neg-1",
    );

    expect(db.pedidos[0].estado).toBe("esperando_pago");
    expect(repo.leads[0].stage).toBe("esperando_aprobacion"); // sigue esperando comprobante
    expect(resto.customerReply?.to).toBe("57300000000");
    expect(resto.customerReply?.text).toMatch(/^Pedido #1: /);
    expect(resto.customerReply?.text).toContain("Le faltan");
    expect(resto.ownerReply.text).toContain("Laura");

    await mandarComprobante(7000, "M2");

    expect(db.pedidos[0].estado).toBe("por_verificar");
    expect(db.pedidos[0].monto_pagado).toBe(10000);
    const aviso = notifier.sent.at(-1)!;
    expect(aviso.text).not.toContain("El comprobante dice"); // 7000 era justo lo que faltaba
    expect(aviso.botones).toHaveLength(2);

    await handleOwnerApproval(ownerMsg("sí 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1");
    expect(db.pedidos[0].estado).toBe("aprobado");
  });

  it("'RESTO 1' escrito funciona igual que el botón", async () => {
    const { repo, db, pedidos, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(3000, "M1");

    await handleOwnerApproval(ownerMsg("RESTO 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1");

    expect(db.pedidos[0].estado).toBe("esperando_pago");
  });

  it("no se puede pedir el resto de un pedido que ya está pago completo", async () => {
    const { repo, db, pedidos, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(10000, "M1");

    const { ownerReply, customerReply } = await handleOwnerApproval(
      ownerMsg("RESTO 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1",
    );

    expect(customerReply).toBeUndefined();
    expect(ownerReply.text).toContain("no veo un pago parcial");
    expect(db.pedidos[0].estado).toBe("por_verificar");
  });

  it("al rechazar con plata de por medio, el cliente sabe qué pasa con su pago y la dueña recibe el recordatorio", async () => {
    const { repo, db, pedidos, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(3000, "M1");

    const { ownerReply, customerReply } = await handleOwnerApproval(
      ownerMsg("Rechazar", `rechazar:${db.pedidos[0].id}`), tiendaConPagos, repo, new Date(), pedidos, "neg-1",
    );

    expect(db.pedidos[0].estado).toBe("rechazado");
    expect(customerReply?.text).toContain("el pedido era de");
    // T-67: en el mismo mensaje se le pide la cuenta.
    expect(customerReply?.text).toContain("envíenos el banco o Nequi");
    expect(ownerReply.text).toContain("hay que devolvérselos");
    expect(db.pedidos[0].devolucion_estado).toBe("pidiendo_cuenta");
  });

  it("T-67: el cliente manda la cuenta → queda anotada, se le confirma y la dueña la recibe", async () => {
    const { repo, db, pedidos, notifier, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(3000, "M1");
    await handleOwnerApproval(ownerMsg("no 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1");
    const avisosAntes = notifier.sent.length;

    const result = await handleIncoming(
      msg("Nequi 300 123 4567 Laura Gómez"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier,
      undefined, "neg-1", undefined, undefined, undefined, pedidos,
    );

    expect(db.pedidos[0].devolucion_estado).toBe("pendiente");
    expect(db.pedidos[0].devolucion_cuenta).toBe("Nequi 300 123 4567 Laura Gómez");
    expect(result.messages[0].text).toContain("anotamos su cuenta");
    expect(notifier.sent).toHaveLength(avisosAntes + 1);
    expect(notifier.sent.at(-1)!.text).toContain("Nequi 300 123 4567 Laura Gómez");
    expect(notifier.sent.at(-1)!.text).toContain("pedido #1");
  });

  it("T-67: un mensaje sin número de cuenta sigue la conversación normal y la devolución sigue esperando", async () => {
    const { repo, db, pedidos, notifier, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(3000, "M1");
    await handleOwnerApproval(ownerMsg("no 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1");

    const result = await handleIncoming(
      msg("hola"), tiendaConPagos, repo, new Date(), undefined, undefined, undefined, notifier,
      undefined, "neg-1", undefined, undefined, undefined, pedidos,
    );

    expect(result.messages[0].text).not.toContain("anotamos su cuenta");
    expect(db.pedidos[0].devolucion_estado).toBe("pidiendo_cuenta");
  });

  it("T-67: sin la migración 0025 el rechazo no pide la cuenta (no habría dónde anotarla)", async () => {
    const { repo, db, pedidos, mandarComprobante } = await pedidoConfirmado();
    await mandarComprobante(3000, "M1");
    pedidos.pedirCuentaDevolucion = async () => {
      throw new Error('column "devolucion_estado" does not exist');
    };

    const { ownerReply, customerReply } = await handleOwnerApproval(
      ownerMsg("no 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1",
    );

    expect(customerReply?.text).toContain("Si ya transfirió, escríbanos y coordinamos la devolución");
    expect(ownerReply.text).toContain("recuerde devolvérselos");
    expect(db.pedidos[0].estado).toBe("rechazado");
  });

  it("un rechazo sin comprobante sigue con el mensaje de siempre", async () => {
    const { repo, pedidos } = await pedidoConfirmado();

    const { ownerReply, customerReply } = await handleOwnerApproval(
      ownerMsg("no 1"), tiendaConPagos, repo, new Date(), pedidos, "neg-1",
    );

    expect(customerReply?.text).not.toContain("devolución");
    expect(ownerReply.text).not.toContain("devolvérselos");
  });
});

// T-120: el anuncio que trajo al cliente.
describe("handleIncoming — origen del anuncio (T-120)", () => {
  const anuncio = { tipo: "anuncio" as const, id: "A1", titulo: "Limpieza facial 2x1" };

  it("lo guarda en el lead la primera vez y no lo pisa otro anuncio", async () => {
    const repo = new InMemoryRepo();
    await handleIncoming({ ...msg("hola"), origen: anuncio }, config, repo, new Date(), fakeLLM());
    expect(repo.leads[0].origen).toEqual(anuncio);

    await handleIncoming(
      { ...msg("limpieza facial"), origen: { tipo: "anuncio", id: "B2", titulo: "Otro" } },
      config,
      repo,
      new Date(),
      fakeLLM(),
    );
    await handleIncoming(msg("Laura"), config, repo, new Date(), fakeLLM());
    expect(repo.leads[0].origen).toEqual(anuncio);
  });

  it("un lead que ya existía sin origen lo toma cuando llega desde un anuncio", async () => {
    const repo = new InMemoryRepo();
    await handleIncoming(msg("hola"), config, repo, new Date(), fakeLLM());
    expect(repo.leads[0].origen).toBeUndefined();

    await handleIncoming({ ...msg("limpieza facial"), origen: anuncio }, config, repo, new Date(), fakeLLM());
    expect(repo.leads[0].origen).toEqual(anuncio);
  });

  it("el aviso a la dueña dice por qué anuncio llegó", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    await handleIncoming({ ...msg("limpieza facial"), origen: anuncio }, configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("Laura"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("mañana a las 3"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    await handleIncoming(msg("sí"), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);

    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].text).toContain("Llegó por: anuncio «Limpieza facial 2x1»");
  });

  it("sin anuncio, el aviso no trae la línea", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    for (const t of ["limpieza facial", "Laura", "mañana a las 3", "sí"]) {
      await handleIncoming(msg(t), configConNotify, repo, new Date(), fakeLLM(), undefined, undefined, notifier);
    }
    expect(notifier.sent[0].text).not.toContain("Llegó por");
  });
});

// T-121: catálogo en PDF.
describe("handleIncoming — catálogo en PDF (T-121)", () => {
  const URL_PDF = "https://x.supabase.co/storage/v1/object/public/catalogos/n/catalogo-1.pdf";
  const conCatalogo = (enviarAlSaludar: boolean): BusinessConfig => ({
    ...config,
    catalogoPdf: { url: URL_PDF, nombreArchivo: "Catálogo 2026.pdf", enviarAlSaludar },
  });

  it("con el interruptor prendido, el primer mensaje recibe el saludo y después el PDF", async () => {
    const repo = new InMemoryRepo();
    const { messages } = await handleIncoming(msg("hola"), conCatalogo(true), repo, new Date(), fakeLLM());
    expect(messages.length).toBeGreaterThan(1);
    expect(messages[0].documento).toBeUndefined();
    expect(messages.at(-1)?.documento).toEqual({ url: URL_PDF, nombreArchivo: "Catálogo 2026.pdf" });

    const segundo = await handleIncoming(msg("limpieza facial"), conCatalogo(true), repo, new Date(), fakeLLM());
    expect(segundo.messages.some((m) => m.documento)).toBe(false);
  });

  it("con el interruptor apagado no sale al saludar, pero sí cuando lo piden", async () => {
    const repo = new InMemoryRepo();
    const primero = await handleIncoming(msg("hola"), conCatalogo(false), repo, new Date(), fakeLLM());
    expect(primero.messages.some((m) => m.documento)).toBe(false);

    const pedido = await handleIncoming(msg("me mandas el catálogo?"), conCatalogo(false), repo, new Date(), fakeLLM());
    expect(pedido.messages.at(-1)?.documento?.url).toBe(URL_PDF);
  });
});

describe("T-155: el cliente pide hablar con una persona", () => {
  it("le avisa a la dueña con el link, le responde al cliente y deja de contestar en esa conversación", async () => {
    const repo = new InMemoryRepo();
    const notifier = fakeNotifier();
    const sessionRepo = new SessionMemoryRepository();
    const ahora = new Date("2026-11-27T15:00:00.000Z");

    const r = await handleIncoming(msg("quiero hablar con una persona"), tiendaConNotify, repo, ahora, undefined, sessionRepo, undefined, notifier);
    expect(r.messages[0].text).toContain("En breve le escribe una persona");
    expect(notifier.sent).toHaveLength(1);
    expect(notifier.sent[0].to).toBe(tiendaConNotify.notifyPhoneNumber);
    expect(notifier.sent[0].text).toContain("wa.me/57300000000");
    expect(repo.leads[0].atencionHumanaDesde).toBe(ahora.toISOString());

    // Una hora después el cliente escribe: silencio, pero el mensaje queda en el historial.
    const despues = await handleIncoming(msg("hola? sigo esperando"), tiendaConNotify, repo, new Date("2026-11-27T16:00:00.000Z"), undefined, sessionRepo, undefined, notifier);
    expect(despues.messages).toEqual([]);
    const sesion = await sessionRepo.getOrCreate("estetica-bella", "57300000000", "mock");
    expect(sesion.history.at(-1)?.text).toBe("hola? sigo esperando");
    expect(notifier.sent).toHaveLength(1); // a la dueña no se le repite el aviso

    // Pasadas las 12 horas, el asistente vuelve a atender.
    const otroDia = await handleIncoming(msg("harina"), tiendaConNotify, repo, new Date("2026-11-28T04:00:00.000Z"), undefined, sessionRepo, undefined, notifier);
    expect(otroDia.messages.length).toBeGreaterThan(0);
  });

  it("sin número de Notificaciones no se calla: no habría nadie que le escriba", async () => {
    const repo = new InMemoryRepo();
    const sinAviso: BusinessConfig = { ...tiendaConNotify, notifyPhoneNumber: undefined };
    const r = await handleIncoming(msg("quiero hablar con una persona"), sinAviso, repo, new Date(), undefined, undefined, undefined, fakeNotifier());
    expect(r.messages[0].text).not.toContain("En breve le escribe una persona");
    expect(repo.leads[0]?.atencionHumanaDesde).toBeUndefined();
  });
});
