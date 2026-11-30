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
          maybeSingle: async () => ({ data: { config } }),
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
          maybeSingle: async () => ({ data: { config } }),
        }),
      }),
      update: (payload: { config: unknown }) => {
        ultimoUpdate = payload.config;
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

beforeEach(() => {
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
