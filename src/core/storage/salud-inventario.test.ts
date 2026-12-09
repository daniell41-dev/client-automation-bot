import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fallaRecienteInventario,
  olvidarFallasInventario,
  registrarFallaInventario,
  VENTANA_FALLA_MS,
} from "@/core/storage/salud-inventario";

describe("salud del inventario (T-226)", () => {
  beforeEach(() => {
    olvidarFallasInventario();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("sin fallas no hay nada que avisar", () => {
    expect(fallaRecienteInventario()).toBeNull();
  });

  it("una falla se informa durante la ventana y después se olvida", () => {
    registrarFallaInventario("guardar el catálogo", new Error("x"), 1_000_000);
    expect(fallaRecienteInventario(1_000_000 + 5 * 60_000)).toEqual({ donde: "guardar el catálogo", haceMin: 5 });
    expect(fallaRecienteInventario(1_000_000 + VENTANA_FALLA_MS + 1)).toBeNull();
  });

  it("dos copias del módulo comparten el registro (portal y webhook se arman por separado)", async () => {
    vi.resetModules();
    const otra = await import("@/core/storage/salud-inventario");
    registrarFallaInventario("leer las unidades", new Error("x"));
    expect(otra.fallaRecienteInventario()?.donde).toBe("leer las unidades");
  });
});
