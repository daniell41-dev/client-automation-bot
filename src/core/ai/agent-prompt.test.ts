import { describe, expect, it } from "vitest";
import {
  buildAgentSystemPrompt,
  buildAgentUserMessage,
  opcionesConUnidades,
  parseAgentResponse,
} from "@/core/ai/agent-prompt";
import type { AgentTurnInput } from "@/core/ai/provider";

const baseInput: AgentTurnInput = {
  businessName: "Estética Bella",
  currency: "COP",
  locale: "es-CO",
  persona: { name: "Isabella", tone: "cálida", language: "español colombiano" },
  services: [
    {
      id: "limpieza-facial",
      name: "Limpieza facial",
      description: "Limpieza profunda",
      price: 120000,
      durationMinutes: 60,
      categoria: "Faciales",
    },
    {
      id: "unas",
      name: "Uñas",
      description: "Manicure semipermanente",
      price: 60000,
      durationMinutes: 45,
    },
  ],
  lead: { yaConfirmado: false, offTopicCount: 0 },
  history: [],
  message: "Hola",
  nowISO: "2026-09-12T15:00:00.000Z", // sábado 12 de septiembre de 2026, 10:00 en Bogotá
  timezone: "America/Bogota",
};

describe("buildAgentSystemPrompt — fecha de hoy (T-20)", () => {
  it("incluye la fecha de hoy en la zona horaria del negocio", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain("Hoy es");
    expect(prompt).toContain("sábado");
    expect(prompt).toContain("12 de septiembre de 2026");
  });

  it("usa la hora local del negocio, no la de UTC crudo", () => {
    // 15:00 UTC son las 10:00 en Bogotá (UTC-5) — si se leyera en UTC diría 15:00.
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain("10:");
    expect(prompt).not.toContain("15:00 (hora del negocio)");
  });
});

describe("buildAgentSystemPrompt", () => {
  it("incluye el nombre, tono y catálogo con precios formateados", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain("Isabella");
    expect(prompt).toContain("Estética Bella");
    expect(prompt).toContain('id="limpieza-facial"');
    expect(prompt).toContain('id="unas"');
    expect(prompt).toContain("120.000");
    expect(prompt).toContain("60 minutos");
  });

  it("incluye el rubro cuando está configurado", () => {
    const prompt = buildAgentSystemPrompt({ ...baseInput, rubro: "restaurante" });
    expect(prompt).toContain("restaurante");
  });

  it("no menciona rubro cuando no está configurado", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).not.toContain("(rubro:");
  });

  it("incluye horarios solo si hay", () => {
    const sinHorarios = buildAgentSystemPrompt(baseInput);
    expect(sinHorarios).not.toContain("Horarios de atención");

    const conHorarios = buildAgentSystemPrompt({
      ...baseInput,
      horarios: [{ dow: 1, abierto: true, tramos: [{ desde: "09:00", hasta: "19:00" }] }],
    });
    expect(conHorarios).toContain("Horarios de atención");
    expect(conHorarios).toContain("Lunes: 09:00 a 19:00");
  });

  it("ordena los días lunes→domingo y junta varios tramos con \"y\"", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      horarios: [
        { dow: 0, abierto: false, tramos: [] }, // domingo, va último
        {
          dow: 1, // lunes, va primero
          abierto: true,
          tramos: [
            { desde: "09:00", hasta: "13:00" },
            { desde: "15:00", hasta: "19:00" },
          ],
        },
      ],
    });
    const idxLunes = prompt.indexOf("- Lunes:");
    const idxDomingo = prompt.indexOf("- Domingo:");
    expect(idxLunes).toBeGreaterThan(-1);
    expect(idxDomingo).toBe(-1); // domingo cerrado no aparece en la lista de abiertos
    expect(prompt).toContain("Lunes: 09:00 a 13:00 y 15:00 a 19:00");
  });

  it("incluye la modalidad de pedidos con sus opciones EXACTAS, solo si el negocio la usa", () => {
    const sinPedidos = buildAgentSystemPrompt(baseInput);
    expect(sinPedidos).not.toContain("pregunta la modalidad de entrega");

    const conPedidos = buildAgentSystemPrompt({
      ...baseInput,
      pedidos: { pregunta: "¿Retirás o comés acá?", opciones: ["Retirar", "Comer aquí"] },
    });
    expect(conPedidos).toContain("¿Retirás o comés acá?");
    expect(conPedidos).toContain("Retirar, Comer aquí");
  });

  it("incluye el knowledge del negocio cuando está configurado", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      knowledge: "Aceptamos tarjetas y transferencias.",
    });
    expect(prompt).toContain("Aceptamos tarjetas y transferencias.");
  });

  it("incluye las reglas rápidas del negocio como respuestas oficiales, solo si hay", () => {
    const sinReglas = buildAgentSystemPrompt(baseInput);
    expect(sinReglas).not.toContain("Respuestas oficiales del negocio");

    const conReglas = buildAgentSystemPrompt({
      ...baseInput,
      reglas: [{ keywords: ["envios", "domicilio"], respuesta: "Hacemos envíos a todo Bogotá." }],
    });
    expect(conReglas).toContain("Respuestas oficiales del negocio");
    expect(conReglas).toContain("Hacemos envíos a todo Bogotá.");
    expect(conReglas).toContain("envios");
  });

  it("instruye a ser breve (tono de WhatsApp, sin markdown ni listas largas)", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toMatch(/breve/i);
    expect(prompt).toMatch(/whatsapp/i);
  });

  it("resume los datos ya conocidos del cliente", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      lead: {
        name: "Carlos",
        serviceId: "unas",
        tentativeDate: "mañana",
        entrega: undefined,
        yaConfirmado: false,
        offTopicCount: 0,
      },
    });
    expect(prompt).toContain("nombre: Carlos");
    expect(prompt).toContain("servicio elegido (id): unas");
    expect(prompt).toContain("fecha tentativa: mañana");
  });

  it("dice 'ninguno todavía' cuando no hay datos del cliente", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain("ninguno todavía");
  });

  it("avisa cuántas veces se fue del tema, solo si ya pasó al menos una vez", () => {
    const sinDesvio = buildAgentSystemPrompt(baseInput);
    expect(sinDesvio).not.toContain("desvió del tema");

    const conDesvio = buildAgentSystemPrompt({
      ...baseInput,
      lead: { ...baseInput.lead, offTopicCount: 2 },
    });
    expect(conDesvio).toContain("2 veces");
  });

  it("avisa de forma DESTACADA cuando la cita ya está confirmada", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      lead: { ...baseInput.lead, name: "Carlos", serviceId: "unas", yaConfirmado: true },
    });
    expect(prompt).toContain("YA ESTÁ CONFIRMADA");
    expect(prompt).toMatch(/NO vuelvas a pedirle/i);
    expect(prompt).toMatch(/reserva NUEVA/i);
  });

  it("no incluye ese aviso cuando la cita todavía no está confirmada", () => {
    expect(buildAgentSystemPrompt(baseInput)).not.toContain("YA ESTÁ CONFIRMADA");
  });

  it("documenta la acción 'reiniciar' como la única forma de corregir datos viejos", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain('"reiniciar"');
    expect(prompt).toMatch(/solo agregan, no borran/i);
  });

  it("instruye el formato de salida en JSON estricto", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toMatch(/JSON/i);
    expect(prompt).toContain('"respuesta"');
    expect(prompt).toContain('"acciones"');
  });

  it("nunca inventa servicios/precios: instruye a usar SOLO el catálogo dado", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toMatch(/nunca inventes otro/i);
  });
});

describe("buildAgentUserMessage", () => {
  it("incluye el historial reciente y el mensaje actual", () => {
    const msg = buildAgentUserMessage({
      ...baseInput,
      history: [
        { role: "user", text: "Hola", timestamp: "" },
        { role: "assistant", text: "¡Hola! ¿En qué te ayudo?", timestamp: "" },
      ],
      message: "quiero uñas",
    });
    expect(msg).toContain("Cliente: Hola");
    expect(msg).toContain("Isabella: ¡Hola! ¿En qué te ayudo?");
    expect(msg).toContain("Mensaje actual del cliente: quiero uñas");
  });

  it("marca el inicio de conversación cuando no hay historial", () => {
    const msg = buildAgentUserMessage(baseInput);
    expect(msg).toContain("(inicio de conversación)");
    // T-240: la nota de la dueña solo va cuando ella escribió.
    expect(msg).not.toContain("persona del negocio");
  });

  it("T-240: lo que la dueña escribió desde la app va como de una persona del negocio, y lo que prometió vale", () => {
    const msg = buildAgentUserMessage({
      ...baseInput,
      history: [
        { role: "user", text: "¿Me hacen descuento?", timestamp: "" },
        { role: "assistant", text: "Te lo dejo en 80 mil", timestamp: "", autor: "duena" },
        { role: "user", text: "ok", timestamp: "" },
      ],
      message: "¿y llega mañana?",
    });
    expect(msg).toContain("Equipo de Estética Bella (persona): Te lo dejo en 80 mil");
    expect(msg).not.toContain("Isabella: Te lo dejo en 80 mil");
    expect(msg).toMatch(/Lo que prometió .* vale: no lo contradigas/);
    expect(msg).toMatch(/no vuelvas a saludar/);
  });
});

describe("parseAgentResponse", () => {
  it("parsea un JSON válido con acciones", () => {
    const raw = JSON.stringify({
      respuesta: "¡Con gusto! ¿Cuál es tu nombre?",
      acciones: [{ tipo: "elegir_servicio", servicioId: "unas" }],
    });
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("esperaba ok:true");
    expect(result.value.respuesta).toBe("¡Con gusto! ¿Cuál es tu nombre?");
    expect(result.value.acciones).toEqual([{ tipo: "elegir_servicio", servicioId: "unas" }]);
  });

  it("tolera que el modelo envuelva el JSON en fences de markdown", () => {
    const raw = '```json\n{"respuesta": "Hola", "acciones": []}\n```';
    const result = parseAgentResponse(raw);
    expect(result.ok && result.value.respuesta).toBe("Hola");
  });

  it("acepta 'acciones' ausente (default vacío)", () => {
    const result = parseAgentResponse('{"respuesta": "Hola"}');
    expect(result.ok && result.value.acciones).toEqual([]);
  });

  it("devuelve motivo 'vacio' si el texto crudo está vacío", () => {
    const result = parseAgentResponse("");
    expect(result).toEqual({ ok: false, motivo: "vacio", raw: "" });
  });

  it("devuelve motivo 'no-json' si no es JSON válido", () => {
    const result = parseAgentResponse("esto no es json");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.motivo).toBe("no-json");
  });

  it("devuelve motivo 'schema' si falta 'respuesta'", () => {
    const result = parseAgentResponse('{"acciones": []}');
    expect(result.ok).toBe(false);
    expect(!result.ok && result.motivo).toBe("schema");
  });

  it("descarta (no invalida todo) una acción con un 'tipo' desconocido, si hay otras válidas", () => {
    const raw = JSON.stringify({
      respuesta: "Hola",
      acciones: [{ tipo: "hacer_magia" }, { tipo: "guardar_nombre", nombre: "Carlos" }],
    });
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.acciones).toEqual([
      { tipo: "guardar_nombre", nombre: "Carlos" },
    ]);
  });

  it("una respuesta con SOLO una acción de 'tipo' desconocido queda con acciones vacío (no falla)", () => {
    const raw = JSON.stringify({ respuesta: "Hola", acciones: [{ tipo: "hacer_magia" }] });
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.acciones).toEqual([]);
  });

  it("descarta una acción a la que le falta el campo requerido, sin invalidar el resto", () => {
    const raw = JSON.stringify({
      respuesta: "Hola",
      acciones: [{ tipo: "elegir_servicio" }, { tipo: "confirmar" }],
    });
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.acciones).toEqual([{ tipo: "confirmar" }]);
  });

  it("recorta el texto crudo a 300 caracteres en el motivo de fallo", () => {
    const raw = "x".repeat(500);
    const result = parseAgentResponse(raw);
    expect(!result.ok && result.raw.length).toBe(300);
  });

  it("acepta las 7 acciones válidas del contrato", () => {
    const raw = JSON.stringify({
      respuesta: "ok",
      acciones: [
        { tipo: "elegir_servicio", servicioId: "unas" },
        { tipo: "guardar_nombre", nombre: "Carlos" },
        { tipo: "guardar_fecha", fecha: "mañana" },
        { tipo: "guardar_modalidad", modalidad: "Retirar" },
        { tipo: "confirmar" },
        { tipo: "fuera_de_contexto" },
        { tipo: "reiniciar" },
      ],
    });
    const result = parseAgentResponse(raw);
    expect(result.ok && result.value.acciones).toHaveLength(7);
  });
});

describe("parseAgentResponse — rescates cuando el JSON no es válido a la primera", () => {
  it("rescata el objeto si el modelo lo rodeó de prosa", () => {
    const raw = 'Claro, acá va: {"respuesta": "¡Hola!", "acciones": []} espero que sirva';
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.respuesta).toBe("¡Hola!");
    expect(result.ok && result.rescatado).toBe(true);
  });

  it("rescata solo el texto de 'respuesta' si el JSON viene truncado a la mitad", () => {
    const raw = '{"respuesta": "¡Sí, tenemos disponibilidad para maña';
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(true);
    expect(result.ok && result.value.respuesta).toBe("¡Sí, tenemos disponibilidad para maña");
    expect(result.ok && result.value.acciones).toEqual([]);
    expect(result.ok && result.rescatado).toBe(true);
  });

  it("un JSON completo y válido a la primera NO se marca como rescatado", () => {
    const result = parseAgentResponse('{"respuesta": "Hola", "acciones": []}');
    expect(result.ok && result.rescatado).toBeUndefined();
  });

  it("si ni el objeto balanceado ni el regex encuentran 'respuesta', devuelve 'no-json'", () => {
    const raw = "esto no es json ni tiene nada rescatable";
    const result = parseAgentResponse(raw);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.motivo).toBe("no-json");
  });
});

describe("buildAgentSystemPrompt — pedido (T-21)", () => {
  const tiendaInput: AgentTurnInput = {
    ...baseInput,
    services: [
      { id: "harina", name: "Harina 1 Kg", description: "Harina pan", price: 5000, modo: "pedido" },
      { id: "corte", name: "Corte de cabello", description: "Corte clásico", price: 20000, durationMinutes: 30, modo: "cita" },
    ],
  };

  it("marca cada ítem con su camino ([SE VENDE] o [SE AGENDA])", () => {
    const prompt = buildAgentSystemPrompt(tiendaInput);
    expect(prompt).toMatch(/Harina 1 Kg.*\[SE VENDE/);
    expect(prompt).toMatch(/Corte de cabello.*\[SE AGENDA/);
  });

  it("un ítem sin `modo` declarado se marca [SE AGENDA] (default = cita)", () => {
    const prompt = buildAgentSystemPrompt(baseInput); // servicios de baseInput no traen `modo`
    const lineaCatalogo = prompt.split("\n").find((l) => l.includes('id="limpieza-facial"'));
    expect(lineaCatalogo).toContain("[SE AGENDA");
    expect(lineaCatalogo).not.toContain("[SE VENDE");
  });

  it("explica la acción guardar_cantidad y el criterio de confirmar para un pedido", () => {
    const prompt = buildAgentSystemPrompt(tiendaInput);
    expect(prompt).toContain('"guardar_cantidad"');
    expect(prompt).toMatch(/al menos un producto cargado/i);
  });

  it("incluye el carrito y el total en los datos que ya tiene del cliente", () => {
    const prompt = buildAgentSystemPrompt({
      ...tiendaInput,
      lead: {
        ...tiendaInput.lead,
        items: [{ servicioId: "harina", nombre: "Harina 1 Kg", cantidad: 2 }],
      },
    });
    expect(prompt).toContain("carrito: 2x Harina 1 Kg");
    expect(prompt).toContain("Total");
  });

  it("sin carrito, no menciona 'carrito:' en los datos conocidos", () => {
    const prompt = buildAgentSystemPrompt(tiendaInput);
    expect(prompt).not.toContain("carrito:");
  });
});

describe("buildAgentSystemPrompt — esperando aprobación de la dueña (T-21/PR5)", () => {
  const tiendaInput: AgentTurnInput = {
    ...baseInput,
    services: [{ id: "harina", name: "Harina 1 Kg", description: "Harina pan", price: 5000, modo: "pedido" }],
  };

  it("avisa de forma destacada que el pedido ya se mandó a la dueña", () => {
    const prompt = buildAgentSystemPrompt({
      ...tiendaInput,
      lead: { ...tiendaInput.lead, esperandoAprobacion: true },
    });
    expect(prompt).toMatch(/ya se le mandó a la dueña/i);
    expect(prompt).toMatch(/no vuelvas a pedir/i);
  });

  it("no dice nada de eso si no está esperando aprobación", () => {
    const prompt = buildAgentSystemPrompt(tiendaInput);
    expect(prompt).not.toMatch(/ya se le mandó a la dueña/i);
  });
});

describe("parseAgentResponse — campos con otro nombre (T-54)", () => {
  it("recupera el nombre y el producto aunque el modelo use 'valor' o 'producto'", () => {
    const raw = JSON.stringify({
      respuesta: "¡Gracias, Valero!",
      acciones: [
        { tipo: "guardar_nombre", valor: "Valero" },
        { tipo: "elegir_servicio", producto: "bandeja" },
        { tipo: "guardar_cantidad", id: "bandeja", cantidad: "2" },
      ],
    });
    const result = parseAgentResponse(raw);
    expect(result.ok && result.value.acciones).toEqual([
      { tipo: "guardar_nombre", nombre: "Valero" },
      { tipo: "elegir_servicio", servicioId: "bandeja" },
      { tipo: "guardar_cantidad", servicioId: "bandeja", cantidad: 2 },
    ]);
  });

  it("una acción sin ningún campo reconocible se sigue descartando", () => {
    const raw = JSON.stringify({ respuesta: "ok", acciones: [{ tipo: "guardar_nombre" }] });
    const result = parseAgentResponse(raw);
    expect(result.ok && result.value.acciones).toEqual([]);
  });
});

// T-120: el anuncio va entre los datos del cliente, no como instrucción.
describe("buildAgentSystemPrompt — origen del anuncio (T-120)", () => {
  it("lo muestra en los datos que ya se tienen del cliente", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      lead: { ...baseInput.lead, origen: "anuncio «Limpieza facial 2x1»" },
    });
    const datos = prompt.slice(prompt.indexOf("Datos que ya tienes de este cliente:"));
    expect(datos).toContain("llegó por: anuncio «Limpieza facial 2x1»");
  });

  it("sin origen no menciona anuncios", () => {
    expect(buildAgentSystemPrompt(baseInput)).not.toContain("llegó por");
  });
});

// T-121: la IA sabe que existe el PDF para no negarlo.
describe("buildAgentSystemPrompt — catálogo en PDF (T-121)", () => {
  it("avisa que el sistema manda el PDF cuando el negocio lo tiene", () => {
    expect(buildAgentSystemPrompt({ ...baseInput, tieneCatalogoPdf: true })).toContain("catálogo en PDF");
  });

  it("sin PDF no lo menciona", () => {
    expect(buildAgentSystemPrompt(baseInput)).not.toContain("catálogo en PDF");
  });
});

// T-123: el modelo a veces manda cada detalle en su propio campo.
describe("parseAgentResponse — talla y color separados (T-123)", () => {
  it("los junta en `variante` para que el motor reconozca los dos", () => {
    const r = parseAgentResponse(
      JSON.stringify({
        respuesta: "Listo",
        acciones: [{ tipo: "guardar_cantidad", servicioId: "jean", cantidad: 6, talla: 30, color: "Blanco" }],
      }),
    );
    expect(r.ok && r.value.acciones[0]).toMatchObject({ variante: "30 Blanco" });
  });

  it("con un solo campo de talla sigue como antes", () => {
    const r = parseAgentResponse(
      JSON.stringify({ respuesta: "Listo", acciones: [{ tipo: "guardar_cantidad", servicioId: "jean", cantidad: 6, talla: 30 }] }),
    );
    expect(r.ok && r.value.acciones[0]).toMatchObject({ variante: "30" });
  });
});

// T-123: el prompt muestra cada detalle con sus opciones.
describe("buildAgentSystemPrompt — varios detalles (T-123)", () => {
  it("lista talla y color y pide una opción de cada uno", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      services: [
        {
          id: "jean",
          name: "Jean",
          description: "Denim",
          price: 35000,
          modo: "pedido",
          detalles: [
            { nombre: "Talla", opciones: ["30", "32"] },
            { nombre: "Color", opciones: ["Blanco", "Azul"] },
          ],
        },
      ],
    });
    expect(prompt).toContain("Talla (opciones): 30, 32. Color (opciones): Blanco, Azul.");
    expect(prompt).toContain("TIENE VARIOS DETALLES");
  });
});

describe("T-172: los precios en otras monedas llevan el nombre de su moneda", () => {
  it("en un negocio en bolívares, la IA ve «$ 1 COP (pesos colombianos)» y no un «$ 1» que parece dólar", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      currency: "VES",
      services: [
        { id: "netflix", name: "Netflix", description: "1 pantalla", price: 3850, otrosPrecios: [{ moneda: "USD", precio: 10 }, { moneda: "COP", precio: 1 }] },
      ],
    }).replace(/ /g, " ");
    expect(prompt).toContain("También: US$ 10 (dólares) · $ 1 COP (pesos colombianos)");
  });
});

describe("T-179: las tallas agotadas se le dicen a la IA", () => {
  const jean = { id: "jean", name: "Jean", description: "Denim", price: 75000, modo: "pedido" as const, detalles: [{ nombre: "Talla", opciones: ["6", "8", "10"] }] };

  it("marca las tallas en 0 para que no las ofrezca ni las anote", () => {
    const prompt = buildAgentSystemPrompt({ ...baseInput, services: [{ ...jean, agotadas: ["6", "10"] }] });
    // T-200: la marca va en la línea; la instrucción, una vez en la leyenda.
    expect(prompt).toContain("[AGOTADAS: 6, 10]");
    expect(prompt).toContain("no las ofrezcas ni las anotes");
  });

  it("sin tallas agotadas no agrega nada", () => {
    expect(buildAgentSystemPrompt({ ...baseInput, services: [jean] })).not.toContain("AGOTADAS");
  });

  it("T-213: las tallas que hay van ya resueltas; la IA no tiene que restar", () => {
    // En la prueba real dijo "la 8 está agotada, solo tenemos la 10" teniendo
    // la 8 dos unidades: confundía lo del carrito con lo que hay.
    const prompt = buildAgentSystemPrompt({ ...baseInput, services: [{ ...jean, agotadas: ["6"] }] });
    expect(prompt).toContain("Talla (con unidades): 8, 10. [TIENE OPCIONES] [AGOTADAS: 6]");
    expect(prompt).not.toContain("Talla (opciones): 6, 8, 10");
    expect(prompt).toContain("Lo que el cliente ya tiene en el carrito no dice qué se acabó");
  });

  it("T-213: sin agotadas la lista sigue igual, y con todas agotadas lo dice", () => {
    expect(opcionesConUnidades(jean.detalles[0])).toBe("Talla (opciones): 6, 8, 10.");
    expect(opcionesConUnidades(jean.detalles[0], ["6", "8", "10"])).toBe("Talla (con unidades): ninguna, todas agotadas.");
  });
});

describe("T-183: estilo de la dueña y ver productos de una categoría", () => {
  it("la información del negocio también manda sobre el estilo, y los stickers se vuelven emojis", () => {
    const prompt = buildAgentSystemPrompt({ ...baseInput, knowledge: "Sé cariñoso con muchos stickers" });
    expect(prompt).toContain("síguelo en cada respuesta: manda sobre el tono de arriba");
    expect(prompt).toContain('Si pide "stickers", usa emojis');
  });

  it("pedir ver un estilo se contesta mostrando productos, no preguntando talla", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain('"quiero ver los rectos"');
    expect(prompt).toContain("No le preguntes talla ni cantidad antes de que elija un producto");
  });
});

describe("T-200: instrucciones más cortas", () => {
  const jean = (id: string) => ({
    id,
    name: `Jean ${id}`,
    description: "",
    price: 75000,
    modo: "pedido" as const,
    detalles: [{ nombre: "Talla", opciones: ["6", "8"] }],
    preciosMayor: [{ desde: 6, precio: 45000 }],
  });

  it("la explicación de cada etiqueta va una sola vez, no en cada producto", () => {
    const prompt = buildAgentSystemPrompt({ ...baseInput, services: [jean("a"), jean("b"), jean("c")] });
    expect(prompt.match(/pregunta cuál quiere y manda "variante"/g)).toHaveLength(1);
    expect(prompt.match(/se cuentan TODAS las unidades del pedido/g)).toHaveLength(1);
    expect(prompt.match(/\[TIENE OPCIONES\]/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("un producto sin descripción no deja «: .» en su línea", () => {
    const prompt = buildAgentSystemPrompt({ ...baseInput, services: [jean("a")] });
    expect(prompt).not.toContain(": .");
    expect(prompt).toContain("Jean a. Precio:");
  });

  it("pide responder todo lo preguntado y cerrar pidiendo lo que falta del pedido", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain("Responde TODO lo que el cliente preguntó");
    expect(prompt).toContain("termina tu respuesta pidiendo UNO de los que faltan");
  });
});

describe("T-216: cuándo pedirle ayuda a la tienda", () => {
  it("decide por lo que necesita la conversación, no por una lista de temas", () => {
    const prompt = buildAgentSystemPrompt(baseInput);
    expect(prompt).toContain("Cuándo pedirle ayuda a la tienda");
    expect(prompt).toContain("Primero responde con lo que tienes");
    // La regla vieja pausaba ante cualquier "descuento", sin dar el precio al mayor.
    expect(prompt).not.toContain("el cliente pide un descuento o negociar el precio");
    // Lo que dice tiene que coincidir con lo que hizo ("si desea, le paso" ya habiéndolo pasado).
    expect(prompt).toContain("no digas ni ofrezcas que lo pasaste");
  });
});

describe("T-203: el color va en la ficha que ve la IA", () => {
  it("«Color: …» en la línea del producto, y nada si no tiene", () => {
    const con = buildAgentSystemPrompt({ ...baseInput, services: [{ id: "b", name: "Bermuda", description: "", price: 1, color: "Azul hielo (celeste)" }] });
    expect(con).toContain("Color: Azul hielo (celeste).");
    const sin = buildAgentSystemPrompt({ ...baseInput, services: [{ id: "b", name: "Bermuda", description: "", price: 1 }] });
    expect(sin).not.toContain("Color:");
  });
});

describe("T-208: solo las acciones que aplican a este negocio", () => {
  it("una tienda sin agenda y con mensaje de cierre no recibe fecha, modalidad, dirección ni «confirmar»", () => {
    const tienda = buildAgentSystemPrompt({
      ...baseInput,
      tieneAgenda: false,
      cierreTienda: true,
      pedidos: { pregunta: "¿Envío o recoger?", opciones: ["Envío", "Recoger"] },
    });
    expect(tienda).not.toContain('"tipo": "guardar_fecha"');
    expect(tienda).not.toContain('"tipo": "guardar_modalidad"');
    expect(tienda).not.toContain('"tipo": "guardar_direccion"');
    expect(tienda).not.toContain('"tipo": "confirmar"');
    expect(tienda).toContain('"tipo": "datos_cierre"');
  });

  it("un negocio con agenda y sin cierre propio las sigue recibiendo", () => {
    const agenda = buildAgentSystemPrompt({ ...baseInput, tieneAgenda: true, pedidos: { pregunta: "¿Domicilio?", opciones: ["Sí", "No"] } });
    expect(agenda).toContain('"tipo": "guardar_fecha"');
    expect(agenda).toContain('"tipo": "guardar_modalidad"');
    expect(agenda).toContain('"tipo": "confirmar"');
  });
});

describe("buildAgentSystemPrompt — lo fijo primero (T-208b)", () => {
  // Google cobra más barata la parte del principio que se repite idéntica
  // entre llamadas: lo que cambia en cada mensaje tiene que ir al final.
  function prefijoComun(a: string, b: string): number {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return i;
  }

  it("dos mensajes distintos, otro día y otro cliente comparten todo hasta la parte del negocio", () => {
    const a = buildAgentSystemPrompt(baseInput);
    const b = buildAgentSystemPrompt({
      ...baseInput,
      message: "cuánto vale la limpieza",
      nowISO: "2026-09-13T20:00:00.000Z",
      services: [baseInput.services[0]],
      lead: { yaConfirmado: false, offTopicCount: 0, name: "Ana" },
    });
    const comun = prefijoComun(a, b);
    // Todo lo del negocio (incluido "Eres Isabella…") queda dentro del prefijo común.
    expect(a.slice(0, comun)).toContain("Eres Isabella");
    expect(a.slice(0, comun)).toContain("Acciones disponibles");
    expect(a.indexOf("Hoy es")).toBeGreaterThan(a.indexOf("Eres Isabella"));
  });

  it("mostrar_foto depende de que el negocio tenga fotos, no de lo que se ve en este turno", () => {
    const sinFotoALaVista = buildAgentSystemPrompt({ ...baseInput, tieneFotos: true });
    expect(sinFotoALaVista).toContain('"mostrar_foto"');
    expect(buildAgentSystemPrompt({ ...baseInput, tieneFotos: false })).not.toContain('"mostrar_foto"');
  });
});

describe("buildAgentSystemPrompt — compras anteriores (T-238)", () => {
  it("sin compras no agrega nada", () => {
    expect(buildAgentSystemPrompt(baseInput)).not.toContain("ya le compró al negocio");
  });

  it("lista lo que compró, con las reglas de uso pegadas, al final (después del catálogo)", () => {
    const prompt = buildAgentSystemPrompt({
      ...baseInput,
      comprasAnteriores: [
        { fecha: "13 nov 2026", productos: ["2 × Jean recto Ref R0002 · Talla 10"], masProductos: 2, modalidad: "Envío nacional", cliente: "Marta", sinConfirmar: false },
        { fecha: "2 nov 2026", productos: ["1 × Uñas"], masProductos: 0, sinConfirmar: true },
      ],
    });
    expect(prompt).toContain("- 13 nov 2026, a nombre de Marta: 2 × Jean recto Ref R0002 · Talla 10 y 2 producto(s) más (Envío nacional)");
    expect(prompt).toContain("- 2 nov 2026: 1 × Uñas [todavía en revisión de la tienda]");
    expect(prompt).toContain("nunca agregues nada al pedido sin que lo pida");
    // Va en la parte que cambia por mensaje: después del catálogo, para no romper el caché (T-208b).
    expect(prompt.indexOf("ya le compró al negocio")).toBeGreaterThan(prompt.indexOf('id="limpieza-facial"'));
  });
});
