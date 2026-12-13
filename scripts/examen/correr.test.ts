/**
 * T-193: el cableado del examen con una IA simulada (sin red, sin crédito).
 * Lo que se prueba es que `correrCaso` vea lo mismo que vería el cliente:
 * el texto, el PDF, el carrito antes y después, y que las verificaciones
 * marquen la falla. Si esto se rompe, una corrida real gastaría crédito
 * midiendo nada.
 */

import { describe, expect, it } from "vitest";

import type { AgentResponse } from "@/core/ai/agent-schema";
import type { AgentTurnInput, ILLMProvider } from "@/core/ai/provider";
import { parseBusinessConfig } from "@/core/config-schema";
import { correrCaso } from "./correr";
import type { Caso } from "./lib";
import { NEGOCIO_EXAMEN } from "./negocio";

/** Una IA que responde lo que le toca a cada turno, en orden. */
function iaGuionada(respuestas: AgentResponse[]): ILLMProvider {
  let i = 0;
  return {
    async enhance(ctx) {
      return ctx.draftResponse;
    },
    async extractDateTime() {
      return null;
    },
    async interpret() {
      return null;
    },
    async runAgent() {
      return respuestas[Math.min(i++, respuestas.length - 1)];
    },
  };
}

const config = parseBusinessConfig(NEGOCIO_EXAMEN)!;

describe("correrCaso", () => {
  it("registra texto, PDF y carrito de cada turno, y marca lo que la IA hizo mal", async () => {
    const caso: Caso = {
      id: "cableado",
      titulo: "prueba de cableado",
      origen: "sintetico",
      turnos: [
        { cliente: "Hola" },
        {
          cliente: "la R0018 viene en tela strech",
          verificar: [{ tipo: "carrito_sin_cambios", categoria: "agrega_sin_pedir", motivo: "no pidió nada" }],
        },
      ],
    };
    const ia = iaGuionada([
      { respuesta: "¡Hola! ¿Qué estás buscando?", acciones: [] },
      // La IA anota la R0018 aunque el cliente solo preguntó: el examen tiene que verlo.
      {
        respuesta: "Sí, es strech. ¿Algo más?",
        acciones: [{ tipo: "guardar_cantidad", servicioId: "jean-r0018", cantidad: 1, variante: "8" }],
      },
    ]);

    const r = await correrCaso(caso, 1, config, ia);

    expect(r.error).toBeUndefined();
    expect(r.turnos).toHaveLength(2);
    // Al saludar sale el PDF (la tienda lo tiene "al saludar").
    expect(r.turnos[0].documentos).toBe(1);
    expect(r.turnos[0].modo).toBe("agente");
    expect(r.turnos[1].respuesta).toContain("strech");
    expect(r.turnos[1].carritoAntes).toEqual([]);
    expect(r.turnos[1].carritoDespues.map((i) => i.serviceId)).toEqual(["jean-r0018"]);
    expect(r.turnos[1].fallas).toEqual([
      expect.objectContaining({ categoria: "agrega_sin_pedir", bloqueante: true }),
    ]);
  });

  it("T-216: ve si el asistente consultó a la tienda, pausó la conversación o ninguna", async () => {
    const caso: Caso = {
      id: "escala",
      titulo: "escala",
      origen: "sintetico",
      turnos: [
        { cliente: "la tela es rigida?", verificar: [{ tipo: "escala", permitidas: ["consulta"], categoria: "otro", motivo: "consulta" }] },
        { cliente: "si llevo 30 me haces descuento?", verificar: [{ tipo: "escala", permitidas: ["ninguna", "consulta"], categoria: "fuera_de_tema", motivo: "no pausar" }] },
        { cliente: "hola?" },
      ],
    };
    const ia = iaGuionada([
      { respuesta: "No tengo ese dato, ya se lo consulto a la tienda.", acciones: [{ tipo: "consultar_tienda", pregunta: "¿la tela es rígida?" }] },
      { respuesta: "Ya le paso su mensaje al equipo.", acciones: [{ tipo: "pasar_a_persona", motivo: "descuento" }] },
      { respuesta: "¿Algo más?", acciones: [] },
    ]);

    const r = await correrCaso(caso, 1, config, ia);

    expect(r.turnos.map((t) => t.escalo)).toEqual(["consulta", "pausa", "ninguna"]);
    expect(r.turnos[0].fallas).toEqual([]);
    expect(r.turnos[1].fallas).toEqual([expect.objectContaining({ categoria: "fuera_de_tema", bloqueante: true, detalle: "escaló: pausa" })]);
    // Pausado, el asistente ya no le responde: es lo que vive el cliente.
    expect(r.turnos[2].respuesta).toBe("");
  });

  it("cada caso arranca con una conversación limpia", async () => {
    const caso: Caso = { id: "limpio", titulo: "limpio", origen: "sintetico", turnos: [{ cliente: "Hola" }] };
    const ia = iaGuionada([{ respuesta: "¡Hola!", acciones: [] }]);
    const a = await correrCaso(caso, 1, config, ia);
    const b = await correrCaso(caso, 2, config, ia);
    // Si el estado se compartiera, el segundo "Hola" ya no sería un saludo y no saldría el PDF.
    expect(a.turnos[0].documentos).toBe(1);
    expect(b.turnos[0].documentos).toBe(1);
  });

  it("T-238: un cliente que vuelve llega con su nombre y lo que compró hace dos semanas", async () => {
    const vistas: AgentTurnInput[] = [];
    const ia: ILLMProvider = {
      ...iaGuionada([{ respuesta: "¡Hola Marta! ¿Otra vez la R0139 en talla 10?", acciones: [] }]),
      async runAgent(input) {
        vistas.push(input);
        return { respuesta: "¡Hola Marta! ¿Otra vez la R0139 en talla 10?", acciones: [] };
      },
    };
    const caso: Caso = {
      id: "vuelve",
      titulo: "cliente que vuelve",
      origen: "sintetico",
      clienteQueVuelve: { nombre: "Marta", compras: [{ servicioId: "bermuda-r0139", variante: "10", cantidad: 6 }] },
      turnos: [{ cliente: "quiero lo mismo de la otra vez" }],
    };
    const r = await correrCaso(caso, 1, config, ia);
    expect(r.error).toBeUndefined();
    // El nombre del lead se borra tras 24 h sin hablar (no había nada en curso):
    // lo que le dice a la IA cómo se llama es el pedido.
    expect(vistas[0].comprasAnteriores).toEqual([
      { fecha: "23 nov 2026", productos: ["6 × Bermuda Baggy Azul Hielo Ref R0139 · Talla 10"], masProductos: 0, cliente: "Marta", sinConfirmar: false },
    ]);
  });
});
