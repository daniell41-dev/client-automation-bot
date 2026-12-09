import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const adminMock = vi.mocked(createAdminClient);
const { GET } = await import("@/app/api/salud-inventario/route");
const { olvidarFallasInventario, registrarFallaInventario } = await import("@/core/storage/salud-inventario");

/** Cliente falso: `rpc("leer_stock").abortSignal(...)` resuelve con `resultado`. */
function cliente(resultado: Promise<{ error: unknown }>) {
  return { rpc: () => ({ abortSignal: () => resultado }) } as unknown as ReturnType<typeof createAdminClient>;
}

describe("GET /api/salud-inventario (T-226)", () => {
  beforeEach(() => {
    adminMock.mockReset();
    olvidarFallasInventario();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("200 cuando la función del inventario responde y no hubo fallas", async () => {
    adminMock.mockReturnValue(cliente(Promise.resolve({ error: null })));
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, inventario: "ok" });
  });

  it("503 si la función no existe (se publicó sin la migración 0040) o no contesta", async () => {
    adminMock.mockReturnValue(cliente(Promise.resolve({ error: { message: "function leer_stock does not exist" } })));
    expect((await GET()).status).toBe(503);
    adminMock.mockReturnValue(cliente(Promise.reject(new Error("abort"))));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, inventario: "falla" });
  });

  it("503 durante un rato después de una falla del inventario, y vuelve a 200 sola", async () => {
    adminMock.mockReturnValue(cliente(Promise.resolve({ error: null })));
    registrarFallaInventario("guardar las unidades del catálogo", new Error("x"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, inventario: "falló hace 0 min" });
    olvidarFallasInventario();
    expect((await GET()).status).toBe(200);
  });

  it("sin Supabase (modo local) responde 200", async () => {
    adminMock.mockReturnValue(null);
    expect((await GET()).status).toBe(200);
  });
});
