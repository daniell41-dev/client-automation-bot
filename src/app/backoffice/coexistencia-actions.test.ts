/**
 * T-234: la action que termina la conexión con coexistencia. Se prueba que
 * solo un admin la use, que no confíe en lo que llega del navegador y que
 * guarde el número que devolvió Meta (no el que dijo el navegador).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getUserRoleMock, createUserClientMock, conectarMock } = vi.hoisted(() => ({
  getUserRoleMock: vi.fn(),
  createUserClientMock: vi.fn(),
  conectarMock: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ getUserRole: getUserRoleMock, createUserClient: createUserClientMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/core/channels/whatsapp/coexistencia", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/channels/whatsapp/coexistencia")>()),
  conectarCoexistencia: conectarMock,
}));

import { conectarWhatsappCoexistencia } from "@/app/backoffice/coexistencia-actions";
import { ErrorCoexistencia } from "@/core/channels/whatsapp/coexistencia";

const NEGOCIO = "8f6e2c1a-3b4d-4e5f-9a7b-1c2d3e4f5a6b";
const datos = { negocioId: NEGOCIO, codigo: "AQBxyz1234567890", wabaId: "123456789012345" };

/** Fake de Supabase: lee el negocio y anota el update. */
function fakeSupabase(updateError: { code?: string; message: string } | null = null) {
  const updates: Record<string, unknown>[] = [];
  return {
    updates,
    client: {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: NEGOCIO, slug: "tienda" } }) }) }),
        update: (fila: Record<string, unknown>) => {
          updates.push(fila);
          return { eq: async () => ({ error: updateError }) };
        },
      }),
    },
  };
}

const originalEnv = { ...process.env };
beforeEach(() => {
  vi.clearAllMocks();
  getUserRoleMock.mockResolvedValue({ userId: "a", email: "a@a.com", role: "admin" });
  process.env.META_APP_ID = "APP";
  process.env.WHATSAPP_APP_SECRET = "SECRETO";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe("conectarWhatsappCoexistencia (T-234)", () => {
  it("una dueña (no admin) no puede conectar números", async () => {
    getUserRoleMock.mockResolvedValue({ userId: "c", email: "c@c.com", role: "cliente" });
    expect(await conectarWhatsappCoexistencia(datos)).toEqual({ error: expect.any(String) });
    expect(conectarMock).not.toHaveBeenCalled();
  });

  it("rechaza una cuenta de WhatsApp que no es un id de Meta (no arma URLs con eso)", async () => {
    const r = await conectarWhatsappCoexistencia({ ...datos, wabaId: "../me/accounts" });
    expect(r).toHaveProperty("error");
    expect(conectarMock).not.toHaveBeenCalled();
  });

  it("sin META_APP_ID avisa qué falta en vez de fallar contra Meta", async () => {
    delete process.env.META_APP_ID;
    const r = await conectarWhatsappCoexistencia(datos);
    expect(r).toEqual({ error: expect.stringContaining("META_APP_ID") });
  });

  it("guarda en el negocio el número que devolvió Meta", async () => {
    const db = fakeSupabase();
    createUserClientMock.mockResolvedValue(db.client);
    conectarMock.mockResolvedValue({ phoneNumberId: "999888777666555", numeroVisible: "+57 300 111 2233", avisos: [], contactosSincronizados: true, historialSincronizado: true });
    const r = await conectarWhatsappCoexistencia(datos);
    expect(r).toMatchObject({ phoneNumberId: "999888777666555", avisos: [] });
    expect("ok" in r && r.ok).toContain("+57 300 111 2233");
    expect(db.updates[0]).toMatchObject({ whatsapp_phone_number_id: "999888777666555" });
    expect(conectarMock.mock.calls[0][1]).toMatchObject({ appId: "APP", appSecret: "SECRETO" });
  });

  it("si el número ya es de otro negocio, lo dice", async () => {
    const db = fakeSupabase({ code: "23505", message: "duplicate" });
    createUserClientMock.mockResolvedValue(db.client);
    conectarMock.mockResolvedValue({ phoneNumberId: "999888777666555", avisos: [] });
    const r = await conectarWhatsappCoexistencia(datos);
    expect(r).toEqual({ error: expect.stringContaining("otro negocio") });
  });

  it("un paso fallido en Meta se explica según el paso, y no se guarda nada", async () => {
    const db = fakeSupabase();
    createUserClientMock.mockResolvedValue(db.client);
    conectarMock.mockRejectedValue(new ErrorCoexistencia("suscripcion", "Permisos insuficientes"));
    const r = await conectarWhatsappCoexistencia(datos);
    expect(r).toEqual({ error: expect.stringContaining("no recibiría mensajes") });
    expect(db.updates).toHaveLength(0);
  });
});
