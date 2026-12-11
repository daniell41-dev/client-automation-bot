import { describe, expect, it } from "vitest";
import type { BusinessConfig, Lead } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import { registrarEcoDeLaApp } from "@/core/engine/eco-app";
import { HORAS_ATENCION_HUMANA, enAtencionHumana } from "@/core/engine/atencion-humana";
import { handleIncoming } from "@/core/handle";

class Repo implements LeadRepository {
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

const config: BusinessConfig = {
  slug: "tienda-jeans",
  name: "Tienda Jeans",
  currency: "COP",
  notifyPhoneNumber: "3001112233",
  services: [],
  messages: {
    welcome: "¡Hola! ¿Qué busca?",
    askName: "¿Nombre?",
    askDate: "¿Fecha?",
    askConfirm: "¿Confirma?",
    serviceInfo: "{{servicio}} {{precio}}",
    captured: "Listo {{nombre}}",
    fallback: "no entendí",
  },
  followUps: [],
};

const CLIENTE = "573009998877";
const ahora = new Date("2026-12-11T15:00:00Z");
const eco = (texto = "Ya te la separo, amiga") => ({ para: CLIENTE, texto, timestamp: ahora.toISOString() });

describe("registrarEcoDeLaApp (T-233)", () => {
  it("la dueña escribe desde la app a un cliente que ya existe: el asistente se calla en ese chat", async () => {
    const repo = new Repo();
    await repo.save({
      id: "l1",
      businessSlug: config.slug,
      channel: "whatsapp",
      contact: CLIENTE,
      state: "interesado",
      stage: "carrito_abierto",
      createdAt: "2026-12-11T14:00:00Z",
      updatedAt: "2026-12-11T14:00:00Z",
      lastInboundAt: "2026-12-11T14:00:00Z",
      followUpsSent: [],
    });

    expect(await registrarEcoDeLaApp(eco(), config, repo, ahora)).toBe("pausado");

    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(lead?.atencionHumanaDesde).toBe(ahora.toISOString());
    // No se toca el resto del lead: la etapa y el último mensaje del cliente siguen.
    expect(lead?.stage).toBe("carrito_abierto");
    expect(lead?.lastInboundAt).toBe("2026-12-11T14:00:00Z");
  });

  it("si la dueña le escribe a alguien que nunca le escribió al asistente, igual queda en pausa", async () => {
    const repo = new Repo();
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(lead).not.toBeNull();
    expect(enAtencionHumana(lead, ahora)).toBe(true);
  });

  it("cada mensaje suyo renueva la pausa: dura mientras ella siga conversando", async () => {
    const repo = new Repo();
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    const despues = new Date(ahora.getTime() + (HORAS_ATENCION_HUMANA - 1) * 3600_000);
    await registrarEcoDeLaApp(eco("¿Le sirve mañana?"), config, repo, despues);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    const masTarde = new Date(ahora.getTime() + (HORAS_ATENCION_HUMANA + 2) * 3600_000);
    expect(enAtencionHumana(lead, masTarde)).toBe(true);
  });

  it("lo que ella escribió queda en el historial, para que el asistente tenga el contexto al volver", async () => {
    const repo = new Repo();
    const sesiones = new SessionMemoryRepository();
    await registrarEcoDeLaApp(eco(), config, repo, ahora, sesiones);
    const sesion = await sesiones.getOrCreate(config.slug, CLIENTE, "whatsapp");
    expect(sesion.history.at(-1)).toMatchObject({ role: "assistant", text: "Ya te la separo, amiga" });
  });

  it("un mensaje de la dueña a su propio número de avisos no pausa nada", async () => {
    const repo = new Repo();
    const r = await registrarEcoDeLaApp({ ...eco(), para: "573001112233" }, config, repo, ahora);
    expect(r).toBe("ignorado");
    expect(repo.leads).toHaveLength(0);
  });

  it("de punta a punta: después del eco, el cliente escribe y el asistente no le contesta encima", async () => {
    const repo = new Repo();
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    const { messages } = await handleIncoming(
      { channel: "whatsapp", businessSlug: config.slug, from: CLIENTE, text: "Listo, gracias", timestamp: ahora.toISOString() },
      config,
      repo,
      new Date(ahora.getTime() + 60_000),
    );
    expect(messages).toEqual([]);
  });
});
