/**
 * T-154: el flujo completo de los datos después del pago. La dueña aprueba,
 * el cliente recibe la primera pregunta, contesta una por una (el código se
 * valida) y la dueña recibe un aviso con todo.
 */
import { describe, expect, it } from "vitest";
import { handleIncoming, handleOwnerApproval } from "@/core/handle";
import type { BusinessConfig, IncomingMessage, Lead, OutgoingMessage } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import { SupabasePedidoRepository } from "@/core/storage/adapters/supabase/pedidos";
import { makeFakeSupabaseDb } from "@/core/storage/adapters/supabase/fake-supabase";

const ahora = new Date("2026-11-29T15:00:00.000Z");
const DUENA = "584125559999";

const tienda = {
  slug: "tienda-virtual",
  name: "Tienda virtual",
  currency: "VES",
  notifyPhoneNumber: DUENA,
  catalogo: { modoPorDefecto: "pedido" },
  pagos: { requiereComprobante: true },
  datosPostPago: [
    { etiqueta: "Perfil", pregunta: "Envíeme el nombre para su perfil." },
    { etiqueta: "Código", pregunta: "Y dígame un código de 4 números para su perfil 📲", codigo4: true },
  ],
  services: [{ id: "netflix", name: "Netflix", description: "Perfil", price: 3850 }],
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

async function pedidoAprobado(config: BusinessConfig = tienda) {
  const lead: Lead = {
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
  };
  const repo = new Repo([lead]);
  const pedidos = new SupabasePedidoRepository(makeFakeSupabaseDb());
  await pedidos.crear({
    negocio: "neg-1",
    leadId: lead.id,
    contacto: lead.contact,
    cliente: "Carla",
    items: [{ serviceId: "netflix", nombre: "Netflix", cantidad: 1, precioUnitario: 3850 }],
    total: 3850,
    moneda: "VES",
    estado: "por_verificar",
  });
  const duena: IncomingMessage = { channel: "whatsapp", businessSlug: config.slug, from: DUENA, text: "sí 1", timestamp: ahora.toISOString() };
  const aprobacion = await handleOwnerApproval(duena, config, repo, ahora, pedidos, "neg-1");
  const avisos: OutgoingMessage[] = [];
  const notifier = {
    async send(m: OutgoingMessage) {
      avisos.push(m);
    },
  };
  const cliente = (text: string, cuando = ahora) =>
    handleIncoming(
      { channel: "mock", businessSlug: config.slug, from: lead.contact, text, timestamp: cuando.toISOString() },
      config, repo, cuando, undefined, undefined, undefined, notifier,
    );
  return { repo, aprobacion, avisos, cliente };
}

describe("T-154: datos después del pago", () => {
  it("al aprobar, el cliente recibe la confirmación con la primera pregunta al final", async () => {
    const { aprobacion } = await pedidoAprobado();
    expect(aprobacion.customerReply?.text.trim().endsWith("Envíeme el nombre para su perfil.")).toBe(true);
  });

  it("contesta una por una; el código se valida; la dueña recibe todo junto", async () => {
    const { repo, avisos, cliente } = await pedidoAprobado();

    expect((await cliente("Carla")).messages[0].text).toBe("Y dígame un código de 4 números para su perfil 📲");
    expect((await cliente("no sé, 12")).messages[0].text).toContain("4 números");
    expect(avisos).toHaveLength(0);

    expect((await cliente("4821")).messages[0].text).toBe("¡Listo, recibido! 🙌 Ya tengo sus datos.");
    expect(avisos).toEqual([
      expect.objectContaining({
        to: DUENA,
        text: "📲 Tienda virtual: el pedido #1 de Carla mandó sus datos:\n• Perfil: Carla\n• Código: 4821",
        // T-212: con la plantilla de aviso, por si la dueña no escribió en 24h.
        plantilla: "aviso",
      }),
    ]);
    expect(repo.leads[0].datosPostPago?.respuestas).toEqual(["Carla", "4821"]);
    // T-239: con la ventana de 24h cerrada solo llega la plantilla; los datos
    // tienen que ir en ella, no solo en el texto.
    expect((avisos[0] as OutgoingMessage & { plantillaParams?: string[] }).plantillaParams?.[2]).toBe(
      "ya mandó sus datos del pedido #1: Perfil: Carla · Código: 4821",
    );
  });

  it("«empezar de nuevo» corta las preguntas y no le llega nada a la dueña", async () => {
    const { repo, avisos, cliente } = await pedidoAprobado();
    await cliente("empezar de nuevo");
    expect(repo.leads[0].datosPostPago ?? null).toBeNull();
    expect(avisos).toHaveLength(0);
  });

  it("un negocio que no pide datos: la confirmación de siempre", async () => {
    const { aprobacion, repo } = await pedidoAprobado({ ...tienda, datosPostPago: undefined } as BusinessConfig);
    expect(aprobacion.customerReply?.text).not.toContain("perfil");
    expect(repo.leads[0].datosPostPago).toBeUndefined();
  });
});

// T-235: los datos dicen en qué productos se piden. El pedido de estas
// pruebas es de Netflix.
describe("T-235: datos después del pago según el producto", () => {
  const conDatos = (datosPostPago: unknown) => ({ ...tienda, datosPostPago }) as BusinessConfig;

  it("si los datos son de otro producto (iCloud), al aprobar Netflix no se pregunta nada", async () => {
    const { aprobacion, repo } = await pedidoAprobado(
      conDatos([{ etiqueta: "Correo", pregunta: "Envíeme el correo de su cuenta.", correo: true, servicios: ["icloud"] }]),
    );
    expect(aprobacion.customerReply?.text).not.toContain("correo");
    expect(repo.leads[0].datosPostPago).toBeUndefined();
  });

  it("si son de Netflix, se preguntan y el aviso dice de qué producto es cada respuesta", async () => {
    const { aprobacion, avisos, cliente } = await pedidoAprobado(
      conDatos([
        { etiqueta: "Perfil", pregunta: "Envíeme el nombre para su perfil.", servicios: ["netflix"] },
        { etiqueta: "Correo", pregunta: "Envíeme el correo de su cuenta.", correo: true, servicios: ["icloud"] },
      ]),
    );
    expect(aprobacion.customerReply?.text.trim().endsWith("Envíeme el nombre para su perfil.")).toBe(true);
    expect((await cliente("Carla")).messages[0].text).toBe("¡Listo, recibido! 🙌 Ya tengo sus datos.");
    expect(avisos[0].text).toBe("📲 Tienda virtual: el pedido #1 de Carla mandó sus datos:\n• Netflix · Perfil: Carla");
  });
});
