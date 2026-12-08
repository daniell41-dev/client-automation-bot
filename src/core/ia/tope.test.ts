import { describe, expect, it } from "vitest";
import { consultarTopeIa, estadoTopeIa, inicioDeMes, TOPE_IA_MENSUAL } from "@/core/ia/tope";
import type { AiUsageRepository } from "@/core/storage/usage-repository";
import { PLANES } from "@/core/planes";

describe("tope de IA por plan (T-147)", () => {
  it("cada plan tiene un tope, y cada plan de arriba trae más que el de abajo", () => {
    const topes = PLANES.map((p) => TOPE_IA_MENSUAL[p]);
    expect(topes.every((t) => t > 0)).toBe(true);
    expect([...topes].sort((a, b) => a - b)).toEqual(topes);
  });

  it("Plus: 600 consultas, aviso desde el 80 % y agotado al llegar", () => {
    expect(estadoTopeIa(479, "plus")).toEqual({ usadas: 479, tope: 600, agotado: false, cerca: false });
    expect(estadoTopeIa(480, "plus")).toMatchObject({ agotado: false, cerca: true });
    expect(estadoTopeIa(600, "plus")).toMatchObject({ agotado: true, cerca: true });
  });

  it("el mes se cuenta en hora de Colombia, no en UTC", () => {
    // 1 de enero a las 2 a. m. UTC = 31 de diciembre a las 9 p. m. en Bogotá.
    expect(inicioDeMes(new Date("2027-01-01T02:00:00.000Z"))).toBe("2026-12-01");
    expect(inicioDeMes(new Date("2027-01-01T06:00:00.000Z"))).toBe("2027-01-01");
  });

  it("lee el consumo desde el primer día del mes", async () => {
    let desdePedido = "";
    const repo: AiUsageRepository = {
      async registrar() {},
      async consultasDesde(_negocio, desde) {
        desdePedido = desde;
        return 620;
      },
    };
    const estado = await consultarTopeIa(repo, "n1", "plus", new Date("2026-12-15T15:00:00.000Z"));
    expect(desdePedido).toBe("2026-12-01");
    expect(estado.agotado).toBe(true);
  });

  it("si la base no responde, sigue con IA (no castiga al negocio por un error de medición)", async () => {
    const repo: AiUsageRepository = {
      async registrar() {},
      async consultasDesde() {
        throw new Error("Supabase caído");
      },
    };
    expect((await consultarTopeIa(repo, "n1", "plus", new Date())).agotado).toBe(false);
  });
});

describe("topes por plan (T-187)", () => {
  it("Pro trae 950 consultas al mes", () => {
    expect(TOPE_IA_MENSUAL.pro).toBe(950);
    expect(estadoTopeIa(949, "pro").agotado).toBe(false);
    expect(estadoTopeIa(950, "pro").agotado).toBe(true);
  });
});

describe("T-207: los topes dejan margen con el precio de lista de enero de 2027", () => {
  it("la IA de un plan usado al tope no pasa del 25 % de su precio (~$34 COP por consulta)", async () => {
    const { PRECIO_PLAN_COP, PLANES } = await import("@/core/planes");
    for (const plan of PLANES) {
      expect(TOPE_IA_MENSUAL[plan] * 34, plan).toBeLessThanOrEqual(PRECIO_PLAN_COP[plan] * 0.25 + 1000);
    }
  });
});
