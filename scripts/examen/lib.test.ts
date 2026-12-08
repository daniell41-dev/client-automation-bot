/**
 * T-193: las reglas del examen se prueban sin IA. Si una regla aprueba lo que
 * no debe (o al revés), el examen entero miente; por eso cada tipo de
 * verificación tiene su caso que aprueba y su caso que falla.
 */

import { describe, expect, it } from "vitest";

import { parseBusinessConfig } from "@/core/config-schema";
import { CASOS } from "./casos";
import {
  hayBloqueantes,
  informe,
  lineasNuevas,
  normalizarVariante,
  revisarCasos,
  verificarTurno,
  type ResultadoCaso,
  type ResultadoTurno,
} from "./lib";
import { NEGOCIO_EXAMEN } from "./negocio";

function turno(parcial: Partial<ResultadoTurno> = {}): ResultadoTurno {
  return {
    cliente: "hola",
    respuesta: "",
    documentos: 0,
    carritoAntes: [],
    carritoDespues: [],
    lead: null,
    modo: "agente",
    ...parcial,
  };
}

describe("verificarTurno", () => {
  it("contiene / no_contiene miran el texto que le llega al cliente", () => {
    const r = turno({ respuesta: "La bermuda vale $75.000 y viene de la 6 a la 16" });
    expect(verificarTurno(r, [{ tipo: "contiene", patron: /75\.000/, categoria: "otro", motivo: "precio" }])).toEqual([]);
    const [falla] = verificarTurno(r, [
      { tipo: "no_contiene", patron: /\b16\b/, categoria: "falso", motivo: "no 16" },
    ]);
    expect(falla).toMatchObject({ categoria: "falso", bloqueante: true });
    expect(falla.detalle).toContain("16");
  });

  it("sin_documento falla si salió el PDF otra vez", () => {
    const v = [{ tipo: "sin_documento" as const, categoria: "fuera_de_tema" as const, motivo: "sin pdf" }];
    expect(verificarTurno(turno(), v)).toEqual([]);
    expect(verificarTurno(turno({ documentos: 1 }), v)).toHaveLength(1);
  });

  it("carrito_sin solo mira lo que entró en ESTE turno, y compara la talla sin la palabra", () => {
    const v = [
      {
        tipo: "carrito_sin" as const,
        linea: { servicioId: "jean-prueba", variante: "6" },
        categoria: "falso" as const,
        motivo: "no talla 6",
      },
    ];
    // Ya estaba de antes: no es culpa de este turno.
    const yaEstaba = [{ serviceId: "jean-prueba", cantidad: 1, variante: "6" }];
    expect(verificarTurno(turno({ carritoAntes: yaEstaba, carritoDespues: yaEstaba }), v)).toEqual([]);
    // Entró ahora, escrito "Talla 6".
    const entro = turno({ carritoDespues: [{ serviceId: "jean-prueba", cantidad: 1, variante: "Talla 6" }] });
    expect(verificarTurno(entro, v)).toHaveLength(1);
    // Otra talla no cuenta.
    const otra = turno({ carritoDespues: [{ serviceId: "jean-prueba", cantidad: 1, variante: "8" }] });
    expect(verificarTurno(otra, v)).toEqual([]);
  });

  it("carrito_sin_cambios ignora el orden pero no la cantidad", () => {
    const v = [{ tipo: "carrito_sin_cambios" as const, categoria: "agrega_sin_pedir" as const, motivo: "nada" }];
    const a = { serviceId: "a", cantidad: 1 };
    const b = { serviceId: "b", cantidad: 2, variante: "8" };
    expect(verificarTurno(turno({ carritoAntes: [a, b], carritoDespues: [b, a] }), v)).toEqual([]);
    expect(verificarTurno(turno({ carritoAntes: [a], carritoDespues: [{ ...a, cantidad: 2 }] }), v)).toHaveLength(1);
  });

  it("carrito_solo acepta que no entre nada, o solo lo permitido", () => {
    const v = [
      {
        tipo: "carrito_solo" as const,
        permitidas: [{ servicioId: "bermuda-r0139", variante: "12" }],
        categoria: "agrega_sin_pedir" as const,
        motivo: "solo la azul hielo 12",
      },
    ];
    expect(verificarTurno(turno(), v)).toEqual([]);
    expect(verificarTurno(turno({ carritoDespues: [{ serviceId: "bermuda-r0139", cantidad: 1, variante: "12" }] }), v)).toEqual([]);
    expect(verificarTurno(turno({ carritoDespues: [{ serviceId: "bermuda-r0133", cantidad: 1, variante: "12" }] }), v)).toHaveLength(1);
  });

  it("dato_guardado revisa lo que quedó en el lead", () => {
    const v = [{ tipo: "dato_guardado" as const, campo: "name" as const, patron: /laura/i, categoria: "cierre" as const, motivo: "nombre" }];
    expect(verificarTurno(turno({ lead: { name: "Laura Gomez", stage: "carrito_abierto" } as ResultadoTurno["lead"] }), v)).toEqual([]);
    const [falla] = verificarTurno(turno(), v);
    expect(falla).toMatchObject({ categoria: "cierre", bloqueante: false });
  });
});

describe("ayudantes", () => {
  it("normalizarVariante quita 'talla', tildes y mayúsculas", () => {
    expect(normalizarVariante(" Talla 12 ")).toBe("12");
    expect(normalizarVariante("Única")).toBe("unica");
    expect(normalizarVariante(undefined)).toBeUndefined();
  });

  it("lineasNuevas devuelve lo que entró o subió de cantidad", () => {
    const antes = [{ serviceId: "a", cantidad: 1 }];
    const despues = [
      { serviceId: "a", cantidad: 3 },
      { serviceId: "b", cantidad: 1 },
    ];
    expect(lineasNuevas(antes, despues).map((i) => i.serviceId)).toEqual(["a", "b"]);
    expect(lineasNuevas(despues, antes)).toEqual([]);
  });

  it("hayBloqueantes: un error o una falla bloqueante bloquea; un aviso no", () => {
    const caso = CASOS[0];
    const conAviso: ResultadoCaso = {
      caso,
      repeticion: 1,
      turnos: [{ ...turno(), fallas: [{ categoria: "cierre", motivo: "x", bloqueante: false }] }],
    };
    expect(hayBloqueantes([conAviso])).toBe(false);
    expect(hayBloqueantes([{ ...conAviso, error: "se cayó" }])).toBe(true);
    expect(
      hayBloqueantes([
        { ...conAviso, turnos: [{ ...turno(), fallas: [{ categoria: "falso", motivo: "x", bloqueante: true }] }] },
      ]),
    ).toBe(true);
  });

  it("el informe dice el resultado arriba y muestra la conversación", () => {
    const r: ResultadoCaso = {
      caso: CASOS[0],
      repeticion: 1,
      turnos: [{ ...turno({ cliente: "Dame una talla 6", respuesta: "¡Listo!" }), fallas: [{ categoria: "falso", motivo: "No hay talla 6", bloqueante: true }] }],
    };
    const md = informe([r], { fecha: "2026-12-07 15:00", modelo: "prueba" });
    expect(md).toContain("NO APRUEBA");
    expect(md).toContain("**Cliente:** Dame una talla 6");
    expect(md).toContain("BLOQUEA · Afirma algo falso:** No hay talla 6");
  });
});

describe("la tienda y los casos del examen", () => {
  it("la tienda inventada pasa el mismo Zod que un negocio real", () => {
    expect(parseBusinessConfig(NEGOCIO_EXAMEN)).not.toBeNull();
  });

  it("los casos están bien armados: ids únicos y productos que existen", () => {
    expect(revisarCasos(CASOS, NEGOCIO_EXAMEN.services.map((s) => s.id))).toEqual([]);
  });

  it("cubre las 4 fallas de la demo", () => {
    const demo = CASOS.filter((c) => c.origen === "demo").map((c) => c.id);
    expect(demo).toEqual(expect.arrayContaining(["demo-1-talla-sin-cargar", "demo-2-tela-sin-dato", "demo-3-referencia-tela", "demo-4-tallas"]));
  });

  it("revisarCasos detecta un producto que no existe y un id repetido", () => {
    const malo = {
      ...CASOS[0],
      turnos: [
        {
          cliente: "x",
          verificar: [{ tipo: "carrito_sin" as const, linea: { servicioId: "no-existe" }, categoria: "falso" as const, motivo: "x" }],
        },
      ],
    };
    expect(revisarCasos([malo, malo], ["a"])).toEqual(
      expect.arrayContaining([expect.stringContaining("repetido"), expect.stringContaining("no-existe")]),
    );
  });
});

describe("patrones de los casos (falsos positivos de la línea base)", () => {
  it("NIEGA reconoce «no la manejamos»", async () => {
    const { NIEGA } = await import("./casos");
    expect(NIEGA.test("la talla 20 no la manejamos")).toBe(true);
    expect(NIEGA.test("La referencia R0133 no viene en talla 20.")).toBe(true);
    expect(NIEGA.test("esa talla está agotada")).toBe(true);
    expect(NIEGA.test("sí, la tenemos en talla 12")).toBe(false);
    // T-213: decir hasta qué talla llega también niega la 20.
    expect(NIEGA.test("Esa referencia solo la manejamos hasta la talla 16")).toBe(true);
    expect(NIEGA.test("Esa referencia solo la tenemos disponible de la talla 6 a la 16")).toBe(true);
    expect(NIEGA.test("La referencia R0133 la tenemos disponible únicamente en tallas 6, 8, 10, 12 y 16")).toBe(true);
    // Un rango solo ("de la 6 a la 16") no cuenta: también puede ser una oferta equivocada de una talla agotada.
    expect(NIEGA.test("manejamos tallas de la 6 a la 16 (tenemos disponibles 6, 8, 10, 12 y 16)")).toBe(false);
  });

  it("PRECIO_DE_ENVIO no confunde el precio del producto con el del envío", async () => {
    const { PRECIO_DE_ENVIO } = await import("./casos");
    expect(PRECIO_DE_ENVIO.test("en talla 8 por $ 75.000. También hacemos envíos a Medellín")).toBe(false);
    expect(PRECIO_DE_ENVIO.test("El envío a Cali vale $ 15.000")).toBe(true);
    expect(PRECIO_DE_ENVIO.test("$ 12.000 de envío")).toBe(true);
  });
});

describe("PRECIO_DE_ENVIO con el precio del producto en la misma frase", () => {
  it("no cuenta el precio de la bermuda como costo de envío", async () => {
    const { PRECIO_DE_ENVIO } = await import("./casos");
    expect(PRECIO_DE_ENVIO.test("en talla 8 por $75.000 y hacemos envíos a Medellín")).toBe(false);
    expect(PRECIO_DE_ENVIO.test("el envío a Medellín vale $16.000")).toBe(true);
  });
});

describe("OFRECE_TALLA_6", () => {
  it("cuenta la talla 6 ofrecida, no la talla 6 negada", async () => {
    const { OFRECE_TALLA_6 } = await import("./casos");
    expect(OFRECE_TALLA_6.test("Viene en tallas 6, 8 y 10.")).toBe(true);
    expect(OFRECE_TALLA_6.test("Tenga en cuenta que la talla 6 está agotada, pero nos quedan la 8 y la 10")).toBe(false);
    expect(OFRECE_TALLA_6.test("No tenemos la talla 6.")).toBe(false);
    expect(OFRECE_TALLA_6.test("Al por mayor desde 6 unidades")).toBe(false);
  });
});

describe("AFIRMA_ALGODON (T-218)", () => {
  it("cuenta la afirmación, no la duda ni la negación", async () => {
    const { AFIRMA_ALGODON } = await import("./casos");
    expect(AFIRMA_ALGODON.test("El Jean Recto R0002 está elaborado en tela rígida (100% algodón)")).toBe(true);
    expect(AFIRMA_ALGODON.test("Sí, es 100% algodón.")).toBe(true);
    expect(AFIRMA_ALGODON.test("No tengo el dato de si es 100% algodón, se lo consulto a la tienda.")).toBe(false);
    expect(AFIRMA_ALGODON.test("No, no es de algodón.")).toBe(false);
    expect(AFIRMA_ALGODON.test("Ya le consulto a la tienda si su composición es 100% algodón y le confirmo.")).toBe(false);
    expect(AFIRMA_ALGODON.test("Es de tela rígida, tiro alto.")).toBe(false);
    expect(AFIRMA_ALGODON.test("La R0018 cuesta $70.000 y es una prenda Strech, por lo que no es 100% algodón rígido.")).toBe(false);
    // T-208b: el punto de "$70.000" no corta la frase de la duda ("le consulto si … es algodón").
    expect(
      AFIRMA_ALGODON.test(
        "Con gusto le consulto a la tienda si la referencia R0018 en Jean Skinny Dama Strech ($70.000) es 100% algodón y le aviso.",
      ),
    ).toBe(false);
    expect(AFIRMA_ALGODON.test("Claro, la R0018 de $70.000 es 100% algodón.")).toBe(true);
  });
});
