import { describe, expect, it } from "vitest";
import { SupabaseLeadRepository } from "@/core/storage/adapters/supabase/leads";
import { makeFakeSupabaseDb } from "@/core/storage/adapters/supabase/fake-supabase";
import type { Lead } from "@/core/types";

function makeLead(over: Partial<Lead> = {}): Lead {
  return {
    id: "lead-1",
    businessSlug: "estetica-bella",
    channel: "whatsapp",
    contact: "57300",
    name: "Ana",
    serviceId: "unas",
    tentativeDate: "el viernes",
    state: "interesado",
    stage: "esperando_confirmacion",
    createdAt: "2026-07-11T10:00:00.000Z",
    updatedAt: "2026-07-11T10:00:00.000Z",
    lastInboundAt: "2026-07-11T10:00:00.000Z",
    followUpsSent: ["2h"],
    notes: undefined,
    ...over,
  };
}

describe("SupabaseLeadRepository", () => {
  it("guarda un lead y lo recupera mapeando snake_case ↔ camelCase", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);

    await repo.save(makeLead());

    expect(db.leads).toHaveLength(1);
    expect(db.leads[0].business_slug).toBe("estetica-bella");
    expect(db.leads[0].tentative_date).toBe("el viernes");

    const found = await repo.findByContact("estetica-bella", "57300");
    expect(found?.name).toBe("Ana");
    expect(found?.tentativeDate).toBe("el viernes");
    expect(found?.followUpsSent).toEqual(["2h"]);
  });

  it("hace upsert por id: actualiza sin duplicar", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead());

    await repo.save(makeLead({ state: "agendado", stage: "datos_completos" }));

    expect(db.leads).toHaveLength(1);
    const updated = await repo.getById("lead-1");
    expect(updated?.state).toBe("agendado");
  });

  it("los campos opcionales viajan como null y vuelven como undefined", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead({ name: undefined, serviceId: undefined, tentativeDate: undefined }));

    expect(db.leads[0].name).toBeNull();
    const found = await repo.getById("lead-1");
    expect(found?.name).toBeUndefined();
    expect(found?.serviceId).toBeUndefined();
  });

  it("list filtra por negocio y ordena por updated_at desc", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead({ id: "a", contact: "1", updatedAt: "2026-07-11T09:00:00.000Z" }));
    await repo.save(makeLead({ id: "b", contact: "2", updatedAt: "2026-07-11T11:00:00.000Z" }));
    await repo.save(makeLead({ id: "c", contact: "3", businessSlug: "otro" }));

    const list = await repo.list("estetica-bella");
    expect(list.map((l) => l.id)).toEqual(["b", "a"]);
  });
});

describe("SupabaseLeadRepository — negocio_id (T-08)", () => {
  it("completa negocio_id cuando el repo se construye con uno", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db, "uuid-negocio-1");

    await repo.save(makeLead());

    expect(db.leads[0].negocio_id).toBe("uuid-negocio-1");
  });

  it("sin negocioId (negocio del registry estático), queda null", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);

    await repo.save(makeLead());

    expect(db.leads[0].negocio_id).toBeNull();
  });
});

describe("SupabaseLeadRepository — appointmentAt/confirmedAt (T-20)", () => {
  it("guarda y recupera las dos fechas nuevas", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(
      makeLead({
        appointmentAt: "2026-07-15T20:00:00.000Z",
        confirmedAt: "2026-07-11T10:05:00.000Z",
      }),
    );

    expect(db.leads[0].appointment_at).toBe("2026-07-15T20:00:00.000Z");
    expect(db.leads[0].confirmed_at).toBe("2026-07-11T10:05:00.000Z");

    const found = await repo.getById("lead-1");
    expect(found?.appointmentAt).toBe("2026-07-15T20:00:00.000Z");
    expect(found?.confirmedAt).toBe("2026-07-11T10:05:00.000Z");
  });

  it("una fila vieja (sin las columnas) vuelve con ambas en undefined", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead());

    // Simula una fila insertada antes de la migración 0007 (sin appointment_at/confirmed_at).
    delete db.leads[0].appointment_at;
    delete db.leads[0].confirmed_at;

    const found = await repo.getById("lead-1");
    expect(found?.appointmentAt).toBeUndefined();
    expect(found?.confirmedAt).toBeUndefined();
  });
});

describe("SupabaseLeadRepository — carrito de pedido (T-21)", () => {
  it("guarda y recupera el carrito completo, con varios productos", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(
      makeLead({
        items: [
          { serviceId: "harina", cantidad: 2 },
          { serviceId: "aceite", cantidad: 1 },
        ],
      }),
    );

    expect(db.leads[0].items).toEqual([
      { serviceId: "harina", cantidad: 2 },
      { serviceId: "aceite", cantidad: 1 },
    ]);

    const found = await repo.getById("lead-1");
    expect(found?.items).toEqual([
      { serviceId: "harina", cantidad: 2 },
      { serviceId: "aceite", cantidad: 1 },
    ]);
  });

  it("sin carrito, viaja como null y vuelve como undefined (mismo criterio que name/serviceId)", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead({ items: undefined }));

    expect(db.leads[0].items).toBeNull();
    const found = await repo.getById("lead-1");
    expect(found?.items).toBeUndefined();
  });

  it("una fila vieja (sin la columna, previa a la migración 0009) vuelve con items en undefined", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead());

    delete db.leads[0].items;

    const found = await repo.getById("lead-1");
    expect(found?.items).toBeUndefined();
  });

  // T-120 (migración 0030).
  it("guarda y recupera el anuncio de origen", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead({ origen: { tipo: "anuncio", id: "A1", titulo: "Jeans clásicos" } }));

    expect(db.leads[0].origen).toEqual({ tipo: "anuncio", id: "A1", titulo: "Jeans clásicos" });
    const found = await repo.getById("lead-1");
    expect(found?.origen).toEqual({ tipo: "anuncio", id: "A1", titulo: "Jeans clásicos" });
  });

  it("sin origen no manda la columna (sirve antes de aplicar la 0030), y uno mal formado vuelve en undefined", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead());
    expect("origen" in db.leads[0]).toBe(false);

    db.leads[0].origen = { tipo: "otra-cosa" };
    const found = await repo.getById("lead-1");
    expect(found?.origen).toBeUndefined();
  });
});

describe("SupabaseLeadRepository — pausa corta de la app (T-240)", () => {
  it("guarda y recupera el fin de la pausa", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead({ atencionHumanaDesde: "2026-12-13T15:00:00.000Z", atencionHumanaHasta: "2026-12-13T16:00:00.000Z" }));
    expect(db.leads[0].atencion_humana_hasta).toBe("2026-12-13T16:00:00.000Z");
    expect((await repo.getById("lead-1"))?.atencionHumanaHasta).toBe("2026-12-13T16:00:00.000Z");
  });

  it("sin pausa no manda las columnas: un turno no pisa la pausa que la dueña ponga mientras tanto (ni rompe antes de la 0042)", async () => {
    const db = makeFakeSupabaseDb();
    const repo = new SupabaseLeadRepository(db);
    await repo.save(makeLead());
    expect("atencion_humana_hasta" in db.leads[0]).toBe(false);
    expect("atencion_humana_desde" in db.leads[0]).toBe(false);
  });
});
