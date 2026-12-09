/**
 * T-12: igual que `backoffice/actions.test.ts` — `guardarConfigParcial` ya
 * validaba con `parseBusinessConfig` (que ahora usa los mismos
 * `servicesSchema`/`personaSchema` que exporta `core/config-schema.ts` para
 * el cliente). Este test prueba que un patch inválido — como si alguien se
 * saltara el editor del portal y mandara el FormData directo — se rechaza
 * igual, sin llegar a escribir en la base.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { esteticaBella } from "@/businesses/estetica-bella/config";

const { getUserRoleMock, createUserClientMock, revalidatePathMock } = vi.hoisted(() => ({
  getUserRoleMock: vi.fn(),
  createUserClientMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  getUserRole: getUserRoleMock,
  createUserClient: createUserClientMock,
}));
// revalidatePath necesita un contexto real de request de Next — fuera de eso
// (como acá, en Vitest) lanza "static generation store missing".
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));
// T-224: el inventario en memoria (sin esto, el adaptador JSON escribiría un archivo).
const { inventarioMock } = vi.hoisted(() => {
  const filas = new Map<string, number>();
  return {
    inventarioMock: {
      filas,
      falla: false,
      async getStock(_n: string, claves: string[]) {
        if (inventarioMock.falla) throw new Error("inventario caído");
        return Object.fromEntries(claves.filter((c) => filas.has(c)).map((c) => [c, filas.get(c)!]));
      },
      async setStockMany(_n: string, f: { clave: string; stock: number }[]) {
        if (inventarioMock.falla) throw new Error("inventario caído");
        for (const x of f) filas.set(x.clave, x.stock);
      },
      async setStock(_n: string, clave: string, stock: number) {
        filas.set(clave, stock);
      },
    },
  };
});
vi.mock("@/core/storage/factory", () => ({ createInventoryRepository: () => inventarioMock }));

import { actualizarWompi, deshacerImportacion, eliminarProductos, guardarConfigParcial, importarProductos } from "@/app/portal/actions";

function formData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

/** Fake mínimo: solo lo que `guardarConfigParcial` toca ANTES de validar el patch. */
function fakeSupabaseConConfig(config: unknown) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { id: "negocio-1", config, updated_at: "2026-12-09T20:00:00.000+00:00" } }),
        }),
      }),
    }),
  };
}

/**
 * Fake que además soporta el `.update(...)` del camino exitoso, y expone
 * `updatedWith` para inspeccionar qué config se terminó guardando.
 */
function fakeSupabaseGuardable(config: unknown): {
  client: { from: (table: string) => unknown };
  updatedWith: () => unknown;
} {
  let ultimoUpdate: unknown;
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { id: "negocio-1", config, updated_at: "2026-12-09T20:00:00.000+00:00" } }),
        }),
      }),
      update: (payload: { config: unknown }) => {
        ultimoUpdate = payload.config;
        // T-225: el update puede llevar varios filtros (slug y versión).
        const filtros = {
          eq: () => filtros,
          select: async () => ({ data: [{ id: "negocio-1" }], error: null }),
        };
        return filtros;
      },
    }),
  };
  return { client, updatedWith: () => ultimoUpdate };
}

beforeEach(() => {
  inventarioMock.filas.clear();
  inventarioMock.falla = false;
  getUserRoleMock.mockReset();
  createUserClientMock.mockReset();
  revalidatePathMock.mockReset();
  getUserRoleMock.mockResolvedValue({ userId: "u1", email: "c@c.com", role: "cliente" });
});

describe("guardarConfigParcial — rechaza un patch inválido sin escribir en la base", () => {
  it("nombre del bot vacío (viola personaSchema, embebido en personas.whatsapp)", async () => {
    createUserClientMock.mockResolvedValue(fakeSupabaseConConfig(esteticaBella));

    const result = await guardarConfigParcial(
      {},
      formData({
        slug: "estetica-bella",
        patch: JSON.stringify({
          personas: { whatsapp: { name: "", tone: "cálida", language: "es" } },
        }),
      }),
    );

    expect(result.error).toBeTruthy();
  });

  it("patch con JSON inválido", async () => {
    createUserClientMock.mockResolvedValue(fakeSupabaseConConfig(esteticaBella));

    const result = await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", patch: "{esto no es json" }),
    );

    expect(result.error).toBe("Los cambios no son JSON válido.");
  });

  it("T-162: una moneda que no está soportada (USDT no es moneda del negocio)", async () => {
    createUserClientMock.mockResolvedValue(fakeSupabaseConConfig(esteticaBella));

    const result = await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", patch: JSON.stringify({ currency: "USDT" }) }),
    );

    expect(result.error).toContain("moneda");
  });
});

/**
 * T-17: el textarea "Información del negocio" (config.ai.knowledge) se movió
 * a Configuración. El editor manda el objeto `ai` COMPLETO (copia de
 * `initialAi` con solo enabled/knowledge editados) para no pisar reglas
 * rápidas ni botonesMenu que el cliente haya cargado antes desde
 * "Respuestas y flujos" (oculta, no borrada) — guardarConfigParcial
 * reemplaza la clave `ai` entera, no hace merge profundo.
 */
describe("guardarConfigParcial — ai.knowledge desde Configuración (T-17)", () => {
  const configConReglas = {
    ...JSON.parse(JSON.stringify(esteticaBella)),
    ai: {
      enabled: true,
      knowledge: "info vieja",
      reglas: [{ keywords: ["horario"], respuesta: "Abrimos de 9 a 18." }],
    },
  };

  it("persiste el knowledge nuevo y el toggle 'enabled' viaja con él", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(configConReglas);
    createUserClientMock.mockResolvedValue(client);

    const result = await guardarConfigParcial(
      {},
      formData({
        slug: "estetica-bella",
        patch: JSON.stringify({
          ai: {
            enabled: false,
            knowledge: "Aceptamos transferencia y Zelle",
            reglas: configConReglas.ai.reglas,
          },
        }),
      }),
    );

    expect(result.ok).toBeTruthy();
    const guardado = updatedWith() as { ai: typeof configConReglas.ai };
    expect(guardado.ai.knowledge).toBe("Aceptamos transferencia y Zelle");
    expect(guardado.ai.enabled).toBe(false);
  });

  it("guardar el knowledge no pisa las reglas rápidas ya configuradas", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(configConReglas);
    createUserClientMock.mockResolvedValue(client);

    await guardarConfigParcial(
      {},
      formData({
        slug: "estetica-bella",
        patch: JSON.stringify({
          ai: {
            enabled: true,
            knowledge: "Aceptamos transferencia y Zelle",
            reglas: configConReglas.ai.reglas, // el editor manda la copia completa
          },
        }),
      }),
    );

    const guardado = updatedWith() as { ai: typeof configConReglas.ai };
    expect(guardado.ai.reglas).toEqual(configConReglas.ai.reglas);
  });
});

/**
 * T-24.6: las credenciales de Wompi se guardan en columnas propias de
 * `negocios` (nunca en `config`, ver el comentario de `actualizarWompi`) a
 * través de su propia action, separada de `guardarConfigParcial`.
 */
describe("actualizarWompi", () => {
  function fakeSupabaseNegocios(): {
    client: { from: (table: string) => unknown };
    updatedWith: () => Record<string, unknown> | undefined;
  } {
    let ultimoUpdate: Record<string, unknown> | undefined;
    const client = {
      from: () => ({
        update: (payload: Record<string, unknown>) => {
          ultimoUpdate = payload;
          return {
            eq: () => ({
              select: async () => ({ data: [{ id: "negocio-1" }], error: null }),
            }),
          };
        },
      }),
    };
    return { client, updatedWith: () => ultimoUpdate };
  }

  it("guarda las tres llaves cuando vienen las tres", async () => {
    const { client, updatedWith } = fakeSupabaseNegocios();
    createUserClientMock.mockResolvedValue(client);

    const result = await actualizarWompi(
      {},
      formData({
        slug: "estetica-bella",
        public_key: "pub_prod_123",
        integrity_secret: "prod_integrity_abc123",
        events_secret: "prod_events_abc123",
      }),
    );

    expect(result.ok).toBeTruthy();
    const guardado = updatedWith();
    expect(guardado?.wompi_public_key).toBe("pub_prod_123");
    expect(guardado?.wompi_integrity_secret).toBe("prod_integrity_abc123");
    expect(guardado?.wompi_events_secret).toBe("prod_events_abc123");
  });

  it("dejar un campo en blanco no lo incluye en el update (no lo borra)", async () => {
    const { client, updatedWith } = fakeSupabaseNegocios();
    createUserClientMock.mockResolvedValue(client);

    await actualizarWompi(
      {},
      formData({
        slug: "estetica-bella",
        public_key: "pub_prod_123",
        integrity_secret: "",
        events_secret: "",
      }),
    );

    const guardado = updatedWith();
    expect(guardado?.wompi_public_key).toBe("pub_prod_123");
    expect(guardado).not.toHaveProperty("wompi_integrity_secret");
    expect(guardado).not.toHaveProperty("wompi_events_secret");
  });

  it("T-49: lo que autocompleta el navegador (un correo) no se guarda como llave", async () => {
    const { client, updatedWith } = fakeSupabaseNegocios();
    createUserClientMock.mockResolvedValue(client);

    const result = await actualizarWompi(
      {},
      formData({ slug: "estetica-bella", public_key: "saboresdelsur@gmail.com", integrity_secret: "", events_secret: "" }),
    );

    expect(result.error).toContain("llave pública");
    expect(updatedWith()).toBeUndefined();
  });

  it("los tres campos vacíos: error, no llega a llamar a Supabase", async () => {
    const result = await actualizarWompi(
      {},
      formData({ slug: "estetica-bella", public_key: "", integrity_secret: "", events_secret: "" }),
    );

    expect(result.error).toBeTruthy();
    expect(createUserClientMock).not.toHaveBeenCalled();
  });

  it("sin sesión: no autorizado", async () => {
    getUserRoleMock.mockResolvedValue(null);

    const result = await actualizarWompi(
      {},
      formData({ slug: "estetica-bella", public_key: "pub_x", integrity_secret: "", events_secret: "" }),
    );

    expect(result.error).toBe("No autorizado.");
  });
});

// T-111: la tarjeta "Seguimiento automático" (T-106) mandaba `seguimientos`
// en el patch, pero la clave no estaba en PATCH_KEYS: el portal decía
// "Configuración guardada" y el cambio se descartaba en silencio.
describe("guardarConfigParcial — seguimiento automático", () => {
  it("guarda el seguimiento encendido con sus textos", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(esteticaBella);
    createUserClientMock.mockResolvedValue(client);

    const result = await guardarConfigParcial(
      {},
      formData({
        slug: "estetica-bella",
        patch: JSON.stringify({ seguimientos: { activo: true, primero: "¿Seguimos, {{nombre}}?" } }),
      }),
    );

    expect(result.ok).toBeTruthy();
    expect((updatedWith() as { seguimientos?: unknown }).seguimientos).toEqual({
      activo: true,
      primero: "¿Seguimos, {{nombre}}?",
    });
  });
});

// T-110: los interruptores de referencia y detalles viajan en `catalogo`.
describe("guardarConfigParcial — campos del catálogo", () => {
  it("guarda los interruptores sin perder la etiqueta ni los otros campos del rubro", async () => {
    const conCatalogo = {
      ...esteticaBella,
      catalogo: { etiqueta: { singular: "Plato", plural: "Menú" }, campos: { stock: true } },
    };
    const { client, updatedWith } = fakeSupabaseGuardable(conCatalogo);
    createUserClientMock.mockResolvedValue(client);

    const result = await guardarConfigParcial(
      {},
      formData({
        slug: "estetica-bella",
        patch: JSON.stringify({
          catalogo: { ...conCatalogo.catalogo, campos: { stock: true, referencia: false, detalles: true } },
        }),
      }),
    );

    expect(result.ok).toBeTruthy();
    expect((updatedWith() as { catalogo?: unknown }).catalogo).toEqual({
      etiqueta: { singular: "Plato", plural: "Menú" },
      campos: { stock: true, referencia: false, detalles: true },
    });
  });
});

// T-117: importar productos y deshacer. El navegador manda los productos ya
// leídos; el servidor los vuelve a validar, los combina con el catálogo de la
// base y guarda el anterior para poder deshacer.
describe("importarProductos / deshacerImportacion", () => {
  const conCatalogo = {
    ...esteticaBella,
    services: [
      ...esteticaBella.services,
      { id: "jean-1", name: "Jean viejo", description: "", price: 30000, modo: "pedido", referencia: "B203" },
    ],
  };
  const importados = [
    { id: "ref-b203", name: "Jean bota campana", description: "", price: 99900, modo: "pedido", referencia: "B203" },
    { id: "ref-b204", name: "Jean skinny", description: "", price: 99900, modo: "pedido", referencia: "B204" },
  ];

  it("combina por referencia, guarda el respaldo y valida todo", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(conCatalogo);
    createUserClientMock.mockResolvedValue(client);
    const r = await importarProductos({}, formData({ slug: "estetica-bella", productos: JSON.stringify(importados) }));
    expect(r.ok).toContain("1 nuevos, 1 actualizados");
    const guardado = updatedWith() as { services: { id: string; name: string }[]; respaldoCatalogo: { services: unknown[] } };
    expect(guardado.services.find((s) => s.id === "jean-1")?.name).toBe("Jean bota campana");
    expect(guardado.services.some((s) => s.id === "ref-b204")).toBe(true);
    expect(guardado.respaldoCatalogo.services).toEqual(conCatalogo.services);
  });

  it("productos inválidos (sin precio) no se guardan", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(conCatalogo);
    createUserClientMock.mockResolvedValue(client);
    const r = await importarProductos({}, formData({ slug: "estetica-bella", productos: JSON.stringify([{ id: "x", name: "X", description: "" }]) }));
    expect(r.error).toBeTruthy();
    expect(updatedWith()).toBeUndefined();
  });

  it("deshacer vuelve al catálogo anterior y borra el respaldo", async () => {
    const conRespaldo = { ...conCatalogo, services: importados, respaldoCatalogo: { fecha: "2026-11-25T00:00:00.000Z", services: conCatalogo.services } };
    const { client, updatedWith } = fakeSupabaseGuardable(conRespaldo);
    createUserClientMock.mockResolvedValue(client);
    const r = await deshacerImportacion({}, formData({ slug: "estetica-bella" }));
    expect(r.ok).toBeTruthy();
    const guardado = updatedWith() as { services: unknown[]; respaldoCatalogo?: unknown };
    expect(guardado.services).toEqual(conCatalogo.services);
    expect(guardado.respaldoCatalogo).toBeUndefined();
  });

  it("sin importación previa, deshacer avisa y no escribe", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(conCatalogo);
    createUserClientMock.mockResolvedValue(client);
    const r = await deshacerImportacion({}, formData({ slug: "estetica-bella" }));
    expect(r.error).toContain("No hay ninguna importación");
    expect(updatedWith()).toBeUndefined();
  });
});

// Resumen del día: el interruptor de Configuración tiene que guardarse (mismo
// error que T-111 si la clave no está en PATCH_KEYS).
describe("guardarConfigParcial — resumen del día", () => {
  it("guarda el interruptor", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(esteticaBella);
    createUserClientMock.mockResolvedValue(client);
    const r = await guardarConfigParcial({}, formData({ slug: "estetica-bella", patch: JSON.stringify({ resumenDiario: { activo: true } }) }));
    expect(r.ok).toBeTruthy();
    expect((updatedWith() as { resumenDiario?: unknown }).resumenDiario).toEqual({ activo: true });
  });
});

describe("T-146: eliminar varios productos y catálogo vacío", () => {
  const conBot = { ...JSON.parse(JSON.stringify(esteticaBella)), botActivo: true };
  const ids = (n: number) => conBot.services.slice(0, n).map((s: { id: string }) => s.id);

  it("elimina los elegidos, guarda el respaldo y no pausa si quedan productos", async () => {
    const fake = fakeSupabaseGuardable(conBot);
    createUserClientMock.mockResolvedValue(fake.client);
    const r = await eliminarProductos({}, formData({ slug: "estetica-bella", ids: JSON.stringify(ids(2)) }));
    expect(r.ok).toBe("Se eliminaron 2 productos.");
    const guardado = fake.updatedWith() as { services: unknown[]; botActivo: boolean; respaldoCatalogo: { motivo: string; services: unknown[] } };
    expect(guardado.services).toHaveLength(conBot.services.length - 2);
    expect(guardado.botActivo).toBe(true);
    expect(guardado.respaldoCatalogo.motivo).toBe("eliminacion");
    expect(guardado.respaldoCatalogo.services).toHaveLength(conBot.services.length);
  });

  it("eliminar todos deja el catálogo vacío, pausa al asistente y lo avisa", async () => {
    const fake = fakeSupabaseGuardable(conBot);
    createUserClientMock.mockResolvedValue(fake.client);
    const r = await eliminarProductos({}, formData({ slug: "estetica-bella", ids: JSON.stringify(ids(conBot.services.length)) }));
    expect(r.ok).toContain("el asistente está en pausa");
    const guardado = fake.updatedWith() as { services: unknown[]; botActivo: boolean };
    expect(guardado.services).toEqual([]);
    expect(guardado.botActivo).toBe(false);
  });

  it("sin productos elegidos no escribe nada", async () => {
    const fake = fakeSupabaseGuardable(conBot);
    createUserClientMock.mockResolvedValue(fake.client);
    const r = await eliminarProductos({}, formData({ slug: "estetica-bella", ids: "[]" }));
    expect(r.error).toBeTruthy();
    expect(fake.updatedWith()).toBeUndefined();
  });

  it("guardar el editor con el catálogo vacío también pausa al asistente", async () => {
    const fake = fakeSupabaseGuardable(conBot);
    createUserClientMock.mockResolvedValue(fake.client);
    const r = await guardarConfigParcial({}, formData({ slug: "estetica-bella", patch: JSON.stringify({ services: [] }) }));
    expect(r.ok).toContain("el asistente está en pausa");
    expect((fake.updatedWith() as { botActivo: boolean }).botActivo).toBe(false);
  });

  it("guardar el catálogo después de eliminar cierra el «Deshacer» (no vuelve a una versión vieja)", async () => {
    const conRespaldo = {
      ...conBot,
      respaldoCatalogo: { fecha: "2026-11-30T10:00:00.000Z", services: conBot.services, motivo: "eliminacion" },
    };
    const fake = fakeSupabaseGuardable(conRespaldo);
    createUserClientMock.mockResolvedValue(fake.client);
    await guardarConfigParcial({}, formData({ slug: "estetica-bella", patch: JSON.stringify({ services: conBot.services.slice(0, 1) }) }));
    expect(fake.updatedWith()).not.toHaveProperty("respaldoCatalogo");
  });

  it("deshacer una eliminación devuelve los productos y avisa que sigue en pausa", async () => {
    const vacio = {
      ...conBot,
      services: [],
      botActivo: false,
      respaldoCatalogo: { fecha: "2026-11-30T10:00:00.000Z", services: conBot.services, motivo: "eliminacion" },
    };
    const fake = fakeSupabaseGuardable(vacio);
    createUserClientMock.mockResolvedValue(fake.client);
    const r = await deshacerImportacion({}, formData({ slug: "estetica-bella" }));
    expect(r.ok).toBe("Listo: los productos volvieron al catálogo. El asistente sigue en pausa: actívelo arriba cuando quiera.");
    expect((fake.updatedWith() as { services: unknown[] }).services).toHaveLength(conBot.services.length);
  });
});

describe("T-224: las unidades viven solo en el inventario", () => {
  const jean = {
    id: "jean",
    name: "Jean de prueba",
    description: "",
    price: 10,
    modo: "pedido",
    variantes: { nombre: "Talla", opciones: ["6", "8", "10"] },
  };
  const tienda = { ...esteticaBella, services: [{ ...jean, unidades: "porOpcion" }] };

  it("guardar el Catálogo escribe en el inventario lo que la dueña tocó y guarda la config sin números", async () => {
    inventarioMock.filas.set("jean", 10).set("jean::6", 0).set("jean::8", 0).set("jean::10", 10);
    const { client, updatedWith } = fakeSupabaseGuardable(tienda);
    createUserClientMock.mockResolvedValue(client);
    // El editor mostraba 10 en la talla 10 (lo real) y la dueña escribió 0.
    const services = [{ ...jean, stockPorOpcion: { "6": 0, "8": 0, "10": 0 }, stock: 0 }];
    const r = await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", patch: JSON.stringify({ services, unidadesEditadas: ["jean::10"] }) }),
    );
    expect(r.ok).toBeTruthy();
    expect(inventarioMock.filas.get("jean::10")).toBe(0);
    expect(inventarioMock.filas.get("jean")).toBe(0);
    const guardado = updatedWith() as { services: Record<string, unknown>[] };
    expect(guardado.services[0]).not.toHaveProperty("stock");
    expect(guardado.services[0]).not.toHaveProperty("stockPorOpcion");
    expect(guardado.services[0].unidades).toBe("porOpcion");
  });

  it("guardar otra cosa (el precio) no pisa lo que descontaron las ventas", async () => {
    inventarioMock.filas.set("jean", 3).set("jean::6", 1).set("jean::8", 1).set("jean::10", 1);
    const { client } = fakeSupabaseGuardable(tienda);
    createUserClientMock.mockResolvedValue(client);
    // El editor se abrió con 5 en la talla 10; mientras tanto se vendieron 4.
    const services = [{ ...jean, price: 12, stockPorOpcion: { "6": 1, "8": 1, "10": 5 }, stock: 7 }];
    await guardarConfigParcial({}, formData({ slug: "estetica-bella", patch: JSON.stringify({ services, unidadesEditadas: [] }) }));
    expect(inventarioMock.filas.get("jean::10")).toBe(1);
  });

  it("si el inventario falla, no se guarda nada y la dueña lo ve (antes decía 'Guardado')", async () => {
    inventarioMock.falla = true;
    const { client, updatedWith } = fakeSupabaseGuardable(tienda);
    createUserClientMock.mockResolvedValue(client);
    const services = [{ ...jean, stockPorOpcion: { "6": 0, "8": 0, "10": 0 }, stock: 0 }];
    const r = await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", patch: JSON.stringify({ services, unidadesEditadas: ["jean::10"] }) }),
    );
    expect(r.error).toContain("No se pudieron guardar las unidades");
    expect(updatedWith()).toBeUndefined();
  });

  it("un catálogo de antes (con números en la config) crea las filas que faltan con esos números y queda sin ellos", async () => {
    const viejo = { ...esteticaBella, services: [{ ...jean, stockPorOpcion: { "6": 2, "8": 0, "10": 4 }, stock: 6 }] };
    const { client, updatedWith } = fakeSupabaseGuardable(viejo);
    createUserClientMock.mockResolvedValue(client);
    await guardarConfigParcial({}, formData({ slug: "estetica-bella", patch: JSON.stringify({ services: viejo.services, unidadesEditadas: [] }) }));
    expect(Object.fromEntries(inventarioMock.filas)).toEqual({ jean: 6, "jean::6": 2, "jean::8": 0, "jean::10": 4 });
    expect((updatedWith() as { services: Record<string, unknown>[] }).services[0]).not.toHaveProperty("stock");
  });

  it("importar escribe las unidades del archivo, guarda las de antes y 'Deshacer' las devuelve", async () => {
    inventarioMock.filas.set("jean", 9);
    const conJean = { ...esteticaBella, services: [{ id: "jean", name: "Jean", description: "", price: 10, modo: "pedido", referencia: "R1", unidades: "total" }] };
    const g = fakeSupabaseGuardable(conJean);
    createUserClientMock.mockResolvedValue(g.client);
    await importarProductos(
      {},
      formData({ slug: "estetica-bella", productos: JSON.stringify([{ id: "ref-r1", name: "Jean", description: "", price: 10, modo: "pedido", referencia: "R1", stock: 20 }]) }),
    );
    expect(inventarioMock.filas.get("jean")).toBe(20);
    const importado = g.updatedWith() as { respaldoCatalogo: { unidades?: Record<string, number> } };
    expect(importado.respaldoCatalogo.unidades).toEqual({ jean: 9 });

    const d = fakeSupabaseGuardable(importado);
    createUserClientMock.mockResolvedValue(d.client);
    await deshacerImportacion({}, formData({ slug: "estetica-bella" }));
    expect(inventarioMock.filas.get("jean")).toBe(9);
  });
});

describe("T-224: deshacer una importación sobre un catálogo de antes", () => {
  it("devuelve el número que el producto tenía en la config si no tenía fila", async () => {
    const viejo = { ...esteticaBella, services: [{ id: "jean", name: "Jean", description: "", price: 10, modo: "pedido", referencia: "R1", stock: 7 }] };
    const g = fakeSupabaseGuardable(viejo);
    createUserClientMock.mockResolvedValue(g.client);
    await importarProductos(
      {},
      formData({ slug: "estetica-bella", productos: JSON.stringify([{ id: "ref-r1", name: "Jean", description: "", price: 10, modo: "pedido", referencia: "R1", stock: 20 }]) }),
    );
    expect(inventarioMock.filas.get("jean")).toBe(20);
    const d = fakeSupabaseGuardable(g.updatedWith());
    createUserClientMock.mockResolvedValue(d.client);
    await deshacerImportacion({}, formData({ slug: "estetica-bella" }));
    expect(inventarioMock.filas.get("jean")).toBe(7);
  });
});

describe("T-225: una pantalla no pisa lo que cambió otra", () => {
  const VERSION = "2026-12-09T20:00:00.000+00:00";

  it("si el negocio cambió desde que se abrió la pantalla, no se guarda nada y se pide recargar", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(esteticaBella);
    createUserClientMock.mockResolvedValue(client);
    const r = await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", version: "2026-12-09T19:00:00.000+00:00", patch: JSON.stringify({ ai: { enabled: true, knowledge: "viejo" } }) }),
    );
    expect(r.error).toContain("Mientras editaba, el negocio cambió");
    expect(updatedWith()).toBeUndefined();
  });

  it("con la misma versión guarda normal", async () => {
    const { client, updatedWith } = fakeSupabaseGuardable(esteticaBella);
    createUserClientMock.mockResolvedValue(client);
    const r = await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", version: VERSION, patch: JSON.stringify({ ai: { enabled: true, knowledge: "nuevo" } }) }),
    );
    expect(r.ok).toBeTruthy();
    expect((updatedWith() as { ai: { knowledge: string } }).ai.knowledge).toBe("nuevo");
  });

  it("si otro guardado ganó entre la lectura y el update, tampoco pisa", async () => {
    const { client } = fakeSupabaseGuardable(esteticaBella);
    // El update no encuentra la fila con esa versión (ya la cambió otro).
    const original = client.from;
    client.from = (t: string) => {
      const tabla = original(t) as Record<string, unknown>;
      return { ...tabla, update: () => { const f = { eq: () => f, select: async () => ({ data: [], error: null }) }; return f; } };
    };
    createUserClientMock.mockResolvedValue(client);
    const r = await guardarConfigParcial({}, formData({ slug: "estetica-bella", version: VERSION, patch: JSON.stringify({ ai: { enabled: true } }) }));
    expect(r.error).toContain("Mientras editaba");
  });

  it("Citas y reservas solo cambia qué se agenda: no revierte precios cambiados en el Catálogo", async () => {
    // El Catálogo ya guardó el precio nuevo (60.000 → 65.000) mientras Citas estaba abierta.
    const conPrecioNuevo = { ...esteticaBella, services: esteticaBella.services.map((s) => (s.id === "unas" ? { ...s, price: 65000 } : s)) };
    const { client, updatedWith } = fakeSupabaseGuardable(conPrecioNuevo);
    createUserClientMock.mockResolvedValue(client);
    await guardarConfigParcial(
      {},
      formData({ slug: "estetica-bella", version: VERSION, patch: JSON.stringify({ reservables: { unas: false }, horarios: [] }) }),
    );
    const guardado = updatedWith() as { services: { id: string; price: number; reservable?: boolean }[] };
    const unas = guardado.services.find((s) => s.id === "unas")!;
    expect(unas.price).toBe(65000);
    expect(unas.reservable).toBe(false);
  });
});
