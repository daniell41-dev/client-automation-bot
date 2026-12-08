/**
 * T-193: corre UNA conversación del examen por el mismo motor que usa el
 * webhook (`handleIncoming`). Separado de `scripts/examen.ts` para poder
 * probar el cableado con una IA simulada (sin red): si esta parte se rompe,
 * el examen gastaría crédito midiendo nada.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { filasDeStock } from "@/core/catalogo/stock-opcion";
import { anotarFotos } from "@/core/engine/fotos-enviadas";
import { handleIncoming } from "@/core/handle";
import { JsonInventoryRepository } from "@/core/storage/adapters/inventory-json";
import { SessionMemoryRepository } from "@/core/storage/adapters/session-memory";
import type { LeadRepository } from "@/core/storage/repository";
import type { ILLMProvider } from "@/core/ai/provider";
import type { BusinessConfig, Lead } from "@/core/types";

import { verificarTurno } from "./lib";
import type { Caso, Escala, ResultadoCaso } from "./lib";

/** Leads en memoria: cada caso arranca con una conversación limpia. */
class LeadsEnMemoria implements LeadRepository {
  private leads: Lead[] = [];
  async findByContact(businessSlug: string, contact: string) {
    return this.leads.find((l) => l.businessSlug === businessSlug && l.contact === contact) ?? null;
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

/**
 * Un lunes a las 3 p. m. en Bogotá, y un minuto más por turno: la hora fija
 * evita que un caso apruebe o falle según el día en que se corre (horarios,
 * saludos de "buenas noches").
 */
const INICIO = Date.parse("2026-12-07T20:00:00.000Z");

export async function correrCaso(caso: Caso, repeticion: number, config: BusinessConfig, llm: ILLMProvider): Promise<ResultadoCaso> {
  const repo = new LeadsEnMemoria();
  const sesiones = new SessionMemoryRepository();
  const carpeta = await mkdtemp(join(tmpdir(), "examen-"));
  const inventario = new JsonInventoryRepository(join(carpeta, "inventario.json"));
  // El inventario arranca con lo que la dueña escribió en el Catálogo (total y cada talla),
  // igual que al guardar en el portal.
  for (const s of config.services) {
    for (const fila of filasDeStock(s)) await inventario.setStock(config.slug, fila.clave, fila.stock);
  }
  // T-198: ventas ya hechas (el Catálogo dice una cosa, el inventario otra).
  for (const [clave, stock] of Object.entries(caso.inventario ?? {})) await inventario.setStock(config.slug, clave, stock);
  const contacto = "573000000001";
  const resultado: ResultadoCaso = { caso, repeticion, turnos: [] };
  // T-216: con número de Notificaciones y un notificador, como en producción:
  // sin ellos el asistente nunca consulta ni pausa, y el examen no vería
  // cuándo escala. Los avisos no salen a ningún lado: solo se cuentan.
  const negocio: BusinessConfig = { ...config, notifyPhoneNumber: config.notifyPhoneNumber ?? "573009990000" };
  let avisos = 0;
  // T-203: como en el webhook, cada foto enviada queda anotada en la conversación con un id.
  const idDeFoto = new Map<string, string>();
  let fotosEnviadas = 0;
  const notificador = {
    async send() {
      avisos++;
    },
  };

  try {
    for (const [i, turno] of caso.turnos.entries()) {
      const ahora = new Date(INICIO + i * 60_000);
      const antes = await repo.findByContact(config.slug, contacto);
      const pausadoAntes = antes?.atencionHumanaDesde;
      const avisosAntes = avisos;
      const { messages, modo, motivoFallback } = await handleIncoming(
        {
          channel: "mock",
          businessSlug: config.slug,
          from: contacto,
          text: turno.cliente,
          timestamp: ahora.toISOString(),
          ...(turno.citaFotoDe && idDeFoto.has(turno.citaFotoDe) && { respondeA: idDeFoto.get(turno.citaFotoDe) }),
        },
        negocio,
        repo,
        ahora,
        llm,
        sesiones,
        undefined,
        notificador,
        inventario,
        config.slug,
      );
      const despues = await repo.findByContact(config.slug, contacto);
      const fotosDelTurno = messages.filter((m) => m.imagenUrl && m.servicioFoto);
      if (fotosDelTurno.length > 0) {
        const turnos = fotosDelTurno.map((m) => {
          const fotoId = `wamid.examen-${++fotosEnviadas}`;
          idDeFoto.set(m.servicioFoto!, fotoId);
          return { role: "assistant" as const, text: `[foto] ${m.text}`, timestamp: ahora.toISOString(), fotoId, servicioFoto: m.servicioFoto };
        });
        await anotarFotos(sesiones, { businessSlug: config.slug, from: contacto, channel: "mock" }, turnos);
      }
      const escalo: Escala =
        despues?.atencionHumanaDesde && despues.atencionHumanaDesde !== pausadoAntes
          ? "pausa"
          : avisos > avisosAntes
            ? "consulta"
            : "ninguna";
      const r = {
        cliente: turno.cliente,
        respuesta: messages.map((m) => m.text).filter(Boolean).join("\n"),
        fotos: messages.filter((m) => m.imagenUrl).map((m) => m.servicioFoto ?? "?"),
        documentos: messages.filter((m) => m.documento).length,
        carritoAntes: antes?.items ?? [],
        carritoDespues: despues?.items ?? [],
        lead: despues
          ? { name: despues.name, direccion: despues.direccion, entrega: despues.entrega, stage: despues.stage }
          : null,
        modo,
        motivoFallback,
        escalo,
      };
      resultado.turnos.push({ ...r, fallas: verificarTurno(r, turno.verificar) });
    }
  } catch (err) {
    resultado.error = err instanceof Error ? err.message : String(err);
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
  return resultado;
}

