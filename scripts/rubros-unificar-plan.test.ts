import { describe, expect, it } from "vitest";
import { planUnificacion } from "./rubros-unificar-plan";
import { RUBROS_UNIFICADOS } from "@/businesses/rubros";

const rubros = [
  { id: "r-estetica", slug: "estetica" },
  { id: "r-peluqueria", slug: "peluqueria" },
  { id: "r-masajes", slug: "masajes" },
  { id: "r-restaurante", slug: "restaurante" },
  { id: "r-ropa", slug: "ropa" },
  { id: "r-servicios", slug: "servicios" },
];

describe("planUnificacion (T-145)", () => {
  it("Belleza hereda el id de Estética (la demo) y Tienda el de Ropa: sus negocios no se mueven", () => {
    const plan = planUnificacion(RUBROS_UNIFICADOS, rubros, [{ id: "n-demo", rubro_id: "r-estetica" }], []);
    expect(plan.renombrar).toEqual([
      { id: "r-estetica", deSlug: "estetica", aSlug: "belleza" },
      { id: "r-ropa", deSlug: "ropa", aSlug: "tienda" },
    ]);
    expect(plan.moverNegocios).toEqual([]);
    expect(plan.borrarRubros.map((r) => r.slug)).toEqual(["peluqueria", "masajes"]);
  });

  it("los negocios de Peluquería y Masajes pasan a Belleza", () => {
    const plan = planUnificacion(RUBROS_UNIFICADOS, rubros, [
      { id: "n-barberia", rubro_id: "r-peluqueria" },
      { id: "n-spa", rubro_id: "r-masajes" },
      { id: "n-resto", rubro_id: "r-restaurante" },
    ], []);
    expect(plan.moverNegocios).toEqual([
      { negocioId: "n-barberia", deRubroId: "r-peluqueria", aSlug: "belleza" },
      { negocioId: "n-spa", deRubroId: "r-masajes", aSlug: "belleza" },
    ]);
  });

  it("una dueña con Estética y Peluquería asignadas queda con una sola asignación de Belleza", () => {
    const plan = planUnificacion(RUBROS_UNIFICADOS, rubros, [], [
      { id: "a1", user_id: "lucia", rubro_id: "r-estetica" },
      { id: "a2", user_id: "lucia", rubro_id: "r-peluqueria" },
      { id: "a3", user_id: "lucia", rubro_id: "r-masajes" },
      { id: "a4", user_id: "ana", rubro_id: "r-masajes" },
    ]);
    expect(plan.borrarAsignaciones).toEqual(["a2", "a3"]);
    expect(plan.moverAsignaciones).toEqual([{ asignacionId: "a4", aSlug: "belleza" }]);
  });

  it("si Belleza ya existe (se corrió el seed antes), Estética también se junta en ella", () => {
    const conBelleza = [...rubros, { id: "r-belleza", slug: "belleza" }];
    const plan = planUnificacion(RUBROS_UNIFICADOS, conBelleza, [{ id: "n-demo", rubro_id: "r-estetica" }], []);
    expect(plan.renombrar.map((r) => r.aSlug)).toEqual(["tienda"]);
    expect(plan.moverNegocios).toEqual([{ negocioId: "n-demo", deRubroId: "r-estetica", aSlug: "belleza" }]);
    expect(plan.borrarRubros.map((r) => r.slug)).toEqual(["estetica", "peluqueria", "masajes"]);
  });

  it("correrlo dos veces no hace nada la segunda", () => {
    const yaUnificados = [
      { id: "r-estetica", slug: "belleza" },
      { id: "r-restaurante", slug: "restaurante" },
      { id: "r-ropa", slug: "tienda" },
      { id: "r-servicios", slug: "servicios" },
    ];
    const plan = planUnificacion(RUBROS_UNIFICADOS, yaUnificados, [{ id: "n", rubro_id: "r-estetica" }], []);
    expect(plan).toEqual({ renombrar: [], moverNegocios: [], moverAsignaciones: [], borrarAsignaciones: [], borrarRubros: [] });
  });
});
