import { describe, expect, it } from "vitest";
import type { BusinessConfig, Lead } from "@/core/types";
import type { LeadRepository } from "@/core/storage/repository";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import { registrarEcoDeLaApp } from "@/core/engine/eco-app";
import { HORAS_ATENCION_HUMANA, enAtencionHumana, esPausaDeLaApp } from "@/core/engine/atencion-humana";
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
const leadCliente = (): Lead => ({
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
    // T-240: la pausa de la app es corta, una hora por defecto.
    expect(lead?.atencionHumanaHasta).toBe(new Date(ahora.getTime() + 60 * 60_000).toISOString());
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
    await repo.save(leadCliente());
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    const despues = new Date(ahora.getTime() + 50 * 60_000);
    await registrarEcoDeLaApp(eco("¿Le sirve mañana?"), config, repo, despues);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    // 1 h 40 min después del primero, 50 min después del segundo: sigue en pausa.
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 100 * 60_000))).toBe(true);
    // 1 h después del último mensaje de ella, el asistente vuelve.
    expect(enAtencionHumana(lead, new Date(despues.getTime() + 60 * 60_000))).toBe(false);
  });

  it("T-240: si ella deja de escribir, la pausa vence sola a la hora (no a las 12 h)", async () => {
    const repo = new Repo();
    await repo.save(leadCliente());
    await registrarEcoDeLaApp(eco("Ya te confirmo"), config, repo, ahora);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 59 * 60_000))).toBe(true);
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 61 * 60_000))).toBe(false);
  });

  it("T-240: el negocio elige cuánto espera el asistente (relevoMinutos)", async () => {
    const repo = new Repo();
    await repo.save(leadCliente());
    await registrarEcoDeLaApp(eco(), { ...config, relevoMinutos: 15 }, repo, ahora);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 14 * 60_000))).toBe(true);
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 16 * 60_000))).toBe(false);
  });

  it("T-240: un mensaje suyo no acorta la pausa larga de \"Tomar chat\" o de \"quiero una persona\"", async () => {
    const repo = new Repo();
    // Tomó el chat en el portal hace 2 horas: pausa larga (sin `hasta`).
    await repo.save({ ...leadCliente(), atencionHumanaDesde: new Date(ahora.getTime() - 2 * 3600_000).toISOString() });
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(lead?.atencionHumanaHasta).toBeUndefined();
    // Se renueva larga: 11 horas después de su mensaje sigue en pausa.
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + 11 * 3600_000))).toBe(true);
    expect(esPausaDeLaApp(lead)).toBe(false);
  });

  it("T-240: una pausa corta vieja que ya venció no se confunde con una nueva", async () => {
    const repo = new Repo();
    await repo.save({
      ...leadCliente(),
      atencionHumanaDesde: "2026-12-10T10:00:00Z",
      atencionHumanaHasta: "2026-12-10T11:00:00Z",
    });
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(lead?.atencionHumanaHasta).toBe(new Date(ahora.getTime() + 60 * 60_000).toISOString());
  });

  it("T-240: si ella empezó la charla (alguien que nunca le escribió al asistente), la pausa es de 12 h", async () => {
    const repo = new Repo();
    await registrarEcoDeLaApp(eco(), config, repo, ahora);
    // Unos minutos después le vuelve a escribir: no se acorta a una hora.
    await registrarEcoDeLaApp(eco("¿Me confirma?"), config, repo, new Date(ahora.getTime() + 5 * 60_000));
    const lead = await repo.findByContact(config.slug, CLIENTE);
    expect(enAtencionHumana(lead, new Date(ahora.getTime() + (HORAS_ATENCION_HUMANA - 1) * 3600_000))).toBe(true);
    expect(esPausaDeLaApp(lead)).toBe(true);
  });

  it("lo que ella escribió queda en el historial, para que el asistente tenga el contexto al volver", async () => {
    const repo = new Repo();
    const sesiones = new SessionMemoryRepository();
    await registrarEcoDeLaApp(eco(), config, repo, ahora, sesiones);
    const sesion = await sesiones.getOrCreate(config.slug, CLIENTE, "whatsapp");
    // T-240: marcado como de ella, no del asistente.
    expect(sesion.history.at(-1)).toMatchObject({ role: "assistant", text: "Ya te la separo, amiga", autor: "duena" });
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

describe("T-240: la dueña escribe mientras el asistente piensa", () => {
  /**
   * Como el upsert de Supabase: las columnas que no se mandan quedan como
   * estaban (el `Repo` de arriba reemplaza el objeto entero).
   */
  class RepoUpsert extends Repo {
    override async save(lead: Lead) {
      const i = this.leads.findIndex((l) => l.id === lead.id);
      const limpio = Object.fromEntries(Object.entries(lead).filter(([, v]) => v !== undefined)) as Lead;
      if (i >= 0) this.leads[i] = { ...this.leads[i], ...limpio };
      else this.leads.push(limpio);
      return lead;
    }
  }

  it("si su eco llega a mitad del turno, el guardado del turno no le quita la pausa", async () => {
    const repo = new RepoUpsert();
    // Tuvo una pausa corta ayer, ya vencida.
    await repo.save({ ...leadCliente(), atencionHumanaDesde: "2026-12-10T10:00:00Z", atencionHumanaHasta: "2026-12-10T11:00:00Z" });
    const original = repo.findByContact.bind(repo);
    // El turno lee el lead, y justo después llega el eco de la dueña.
    let primera = true;
    repo.findByContact = async (slug: string, contact: string) => {
      const lead = await original(slug, contact);
      if (primera) {
        primera = false;
        const copia = lead ? { ...lead } : null;
        await registrarEcoDeLaApp(eco(), config, repo, new Date(ahora.getTime() + 1000));
        return copia;
      }
      return lead;
    };
    await handleIncoming(
      { channel: "whatsapp", businessSlug: config.slug, from: CLIENTE, text: "hola", timestamp: ahora.toISOString() },
      config,
      repo,
      ahora,
    );
    expect(enAtencionHumana(await original(config.slug, CLIENTE), new Date(ahora.getTime() + 5 * 60_000))).toBe(true);
  });
});
