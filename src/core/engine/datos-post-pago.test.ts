import { describe, expect, it } from "vitest";
import { esperandoDatosPostPago, iniciarDatosPostPago, preguntasDelPedido, registrarDatoPostPago } from "@/core/engine/datos-post-pago";
import type { BusinessConfig, Lead } from "@/core/types";

const config = {
  name: "Tienda virtual",
  datosPostPago: [
    { etiqueta: "Perfil", pregunta: "Envíeme el nombre para su perfil." },
    { etiqueta: "Código", pregunta: "Y un código de 4 números para su perfil 📲", codigo4: true },
  ],
  services: [{ id: "netflix", name: "Netflix", price: 3850 }],
} as unknown as BusinessConfig;
const ahora = new Date("2026-11-29T15:00:00.000Z");
const lead = (...serviceIds: string[]): Lead =>
  ({ id: "l1", contact: "584125550101", name: "Carla", items: serviceIds.map((serviceId) => ({ serviceId, cantidad: 1 })) }) as unknown as Lead;

describe("datos después del pago (T-154)", () => {
  it("al aprobar, arranca con la primera pregunta de la dueña", () => {
    const l = lead();
    expect(iniciarDatosPostPago(l, config, 12, ahora)).toBe("Envíeme el nombre para su perfil.");
    expect(l.datosPostPago).toMatchObject({ pedido: 12, desde: ahora.toISOString(), respuestas: [] });
    expect(l.datosPostPago?.preguntas).toHaveLength(2);
    expect(esperandoDatosPostPago(l, config, ahora)).toBe(true);
  });

  it("un negocio sin preguntas no arranca nada", () => {
    const l = lead();
    expect(iniciarDatosPostPago(l, { ...config, datosPostPago: undefined } as BusinessConfig, 12, ahora)).toBeUndefined();
    expect(l.datosPostPago).toBeUndefined();
  });

  it("pregunta una por una y al final arma el aviso para la dueña", () => {
    const l = lead();
    iniciarDatosPostPago(l, config, 12, ahora);
    expect(registrarDatoPostPago(l, config, " Carla ")).toEqual({ tipo: "siguiente", texto: "Y un código de 4 números para su perfil 📲" });
    const fin = registrarDatoPostPago(l, config, "el código es 4821");
    expect(fin.tipo).toBe("completo");
    if (fin.tipo !== "completo") return;
    expect(fin.texto).toBe("¡Listo, recibido! 🙌 Ya tengo sus datos.");
    expect(fin.aviso).toBe("📲 Tienda virtual: el pedido #12 de Carla mandó sus datos:\n• Perfil: Carla\n• Código: 4821");
    expect(esperandoDatosPostPago(l, config, ahora)).toBe(false);
  });

  it("T-235: el cierre habla en primera persona y con el trato del negocio", () => {
    const tuteo = { ...config, personas: { whatsapp: { name: "Valeria", tone: "", language: "es", trato: "tu" } } } as BusinessConfig;
    const l = lead();
    iniciarDatosPostPago(l, tuteo, 12, ahora);
    registrarDatoPostPago(l, tuteo, "Carla");
    const fin = registrarDatoPostPago(l, tuteo, "4821");
    expect(fin.texto).toBe("¡Listo, recibido! 🙌 Ya tengo tus datos.");
    expect(fin.texto).not.toContain("Tienda virtual");
  });

  it("un código que no son 4 números se vuelve a pedir, sin avanzar", () => {
    const l = lead();
    iniciarDatosPostPago(l, config, 12, ahora);
    registrarDatoPostPago(l, config, "Carla");
    for (const malo of ["12345", "abc", "12"]) {
      const r = registrarDatoPostPago(l, config, malo);
      expect(r.tipo).toBe("invalida");
      expect(r.texto).toContain("4 números");
    }
    expect(l.datosPostPago?.respuestas).toEqual(["Carla"]);
  });

  it("pasadas 48 horas ya no se espera: el siguiente mensaje sigue la conversación normal", () => {
    const l = lead();
    iniciarDatosPostPago(l, config, 12, ahora);
    expect(esperandoDatosPostPago(l, config, new Date(ahora.getTime() + 49 * 3600_000))).toBe(false);
  });
});

// T-235: la tienda de streaming vende Netflix y Disney (perfil y código) e
// iCloud y Canva (el correo del cliente). Cada dato dice en qué productos va.
describe("datos después del pago según el producto (T-235)", () => {
  const tienda = {
    name: "Tienda virtual",
    datosPostPago: [
      { etiqueta: "Perfil", pregunta: "Envíeme el nombre para su perfil.", servicios: ["netflix", "disney"] },
      { etiqueta: "Código", pregunta: "Dígame un código de 4 números.", codigo4: true, servicios: ["netflix", "disney"] },
      { etiqueta: "Correo", pregunta: "Envíeme el correo de su cuenta.", correo: true, servicios: ["icloud", "canva"] },
    ],
    services: [
      { id: "netflix", name: "Netflix", price: 3850 },
      { id: "disney", name: "Disney", price: 5775 },
      { id: "icloud", name: "iCloud", price: 2000 },
      { id: "canva", name: "Canva", price: 2000 },
      { id: "youtube", name: "YouTube", price: 2000 },
    ],
  } as unknown as BusinessConfig;

  it("quien compra iCloud recibe solo la pregunta del correo, sin perfil ni código", () => {
    const l = lead("icloud");
    expect(iniciarDatosPostPago(l, tienda, 7, ahora)).toBe("Envíeme el correo de su cuenta.");
    expect(l.datosPostPago?.preguntas?.map((p) => p.etiqueta)).toEqual(["Correo"]);
  });

  it("un producto sin datos asignados no arranca preguntas: el pedido termina en el mensaje de aceptado", () => {
    const l = lead("youtube");
    expect(iniciarDatosPostPago(l, tienda, 7, ahora)).toBeUndefined();
    expect(l.datosPostPago).toBeUndefined();
  });

  it("con dos productos que piden datos, pregunta por cada uno con su nombre delante", () => {
    expect(preguntasDelPedido(tienda, ["netflix", "icloud"]).map((p) => p.pregunta)).toEqual([
      "Para Netflix: Envíeme el nombre para su perfil.",
      "Para Netflix: Dígame un código de 4 números.",
      "Para iCloud: Envíeme el correo de su cuenta.",
    ]);
    // Netflix y Disney necesitan un perfil cada uno, no uno compartido.
    expect(preguntasDelPedido(tienda, ["netflix", "disney"]).map((p) => `${p.producto} ${p.etiqueta}`)).toEqual([
      "Netflix Perfil",
      "Netflix Código",
      "Disney Perfil",
      "Disney Código",
    ]);
  });

  it("con un solo producto la pregunta va tal cual, sin el nombre delante", () => {
    expect(preguntasDelPedido(tienda, ["netflix", "youtube"]).map((p) => p.pregunta)).toEqual([
      "Envíeme el nombre para su perfil.",
      "Dígame un código de 4 números.",
    ]);
  });

  it("dos líneas del mismo producto preguntan una sola vez", () => {
    expect(preguntasDelPedido(tienda, ["netflix", "netflix"])).toHaveLength(2);
  });

  it("los datos de todo el negocio van primero y una sola vez", () => {
    const conGeneral = {
      ...tienda,
      datosPostPago: [{ etiqueta: "Teléfono", pregunta: "¿A qué número le escribimos?" }, ...tienda.datosPostPago!],
    } as BusinessConfig;
    expect(preguntasDelPedido(conGeneral, ["icloud", "canva"]).map((p) => p.pregunta)).toEqual([
      "¿A qué número le escribimos?",
      "Para iCloud: Envíeme el correo de su cuenta.",
      "Para Canva: Envíeme el correo de su cuenta.",
    ]);
  });

  it("un producto que ya no está en el catálogo se salta", () => {
    expect(preguntasDelPedido(tienda, ["borrado", "icloud"]).map((p) => p.pregunta)).toEqual(["Envíeme el correo de su cuenta."]);
  });

  it("un carrito grande no pasa de 8 preguntas", () => {
    const muchos = {
      ...tienda,
      datosPostPago: [{ etiqueta: "Perfil", pregunta: "Perfil", servicios: ["a", "b", "c", "d", "e"] }, { etiqueta: "Código", pregunta: "Código", servicios: ["a", "b", "c", "d", "e"] }],
      services: ["a", "b", "c", "d", "e"].map((id) => ({ id, name: id.toUpperCase(), price: 1 })),
    } as unknown as BusinessConfig;
    expect(preguntasDelPedido(muchos, ["a", "b", "c", "d", "e"])).toHaveLength(8);
  });

  it("el correo se valida: se queda solo con el correo y lo que no es correo se vuelve a pedir", () => {
    const l = lead("icloud");
    iniciarDatosPostPago(l, tienda, 7, ahora);
    for (const malo of ["gracias", "carla@gmail", "mi correo es carla"]) {
      const r = registrarDatoPostPago(l, tienda, malo);
      expect(r.tipo).toBe("invalida");
      expect(r.texto).toBe("Necesito un correo, por ejemplo nombre@gmail.com. Envíeme el correo de su cuenta.");
    }
    const fin = registrarDatoPostPago(l, tienda, "es Carla.Mendoza@gmail.com, gracias");
    expect(fin.tipo).toBe("completo");
    if (fin.tipo !== "completo") return;
    expect(fin.aviso).toBe("📲 Tienda virtual: el pedido #7 de Carla mandó sus datos:\n• iCloud · Correo: Carla.Mendoza@gmail.com");
  });

  it("el aviso a la dueña agrupa cada respuesta con su producto", () => {
    const l = lead("netflix", "icloud");
    iniciarDatosPostPago(l, tienda, 9, ahora);
    registrarDatoPostPago(l, tienda, "Carla");
    registrarDatoPostPago(l, tienda, "4821");
    const fin = registrarDatoPostPago(l, tienda, "carla@gmail.com");
    expect(fin.tipo).toBe("completo");
    if (fin.tipo !== "completo") return;
    expect(fin.aviso).toBe(
      "📲 Tienda virtual: el pedido #9 de Carla mandó sus datos:\n• Netflix · Perfil: Carla\n• Netflix · Código: 4821\n• iCloud · Correo: carla@gmail.com",
    );
  });

  // T-239: la plantilla de Meta (dueña sin escribir en 24h) solo lleva el
  // motivo; los datos tienen que ir ahí, con el producto una vez por grupo.
  it("el motivo de la plantilla trae los datos en una línea, agrupados por producto", () => {
    const conGeneral = {
      ...tienda,
      datosPostPago: [{ etiqueta: "Teléfono", pregunta: "¿Su número?" }, ...tienda.datosPostPago!],
    } as BusinessConfig;
    const l = lead("netflix", "icloud");
    iniciarDatosPostPago(l, conGeneral, 9, ahora);
    for (const r of ["3001234567", "Carla", "4821"]) registrarDatoPostPago(l, conGeneral, r);
    const fin = registrarDatoPostPago(l, conGeneral, "carla@gmail.com");
    expect(fin.tipo).toBe("completo");
    if (fin.tipo !== "completo") return;
    expect(fin.motivo).toBe(
      "ya mandó sus datos del pedido #9: Teléfono: 3001234567 | Netflix · Perfil: Carla · Código: 4821 | iCloud · Correo: carla@gmail.com",
    );
    expect(fin.motivo).not.toContain("\n");
  });

  it("sin número de pedido el motivo no lo menciona", () => {
    const l = { ...lead(), datosPostPago: { desde: ahora.toISOString(), respuestas: [] } } as Lead;
    registrarDatoPostPago(l, config, "Carla");
    const fin = registrarDatoPostPago(l, config, "4821");
    expect(fin.tipo === "completo" && fin.motivo).toBe("ya mandó sus datos: Perfil: Carla · Código: 4821");
  });

  it("si la dueña cambia la configuración a mitad de camino, siguen las preguntas con que arrancó", () => {
    const l = lead("netflix");
    iniciarDatosPostPago(l, tienda, 9, ahora);
    registrarDatoPostPago(l, tienda, "Carla");
    const cambiada = { ...tienda, datosPostPago: [{ etiqueta: "Correo", pregunta: "¿Su correo?", correo: true }] } as BusinessConfig;
    expect(esperandoDatosPostPago(l, cambiada, ahora)).toBe(true);
    const fin = registrarDatoPostPago(l, cambiada, "4821");
    expect(fin.tipo).toBe("completo");
    if (fin.tipo !== "completo") return;
    expect(fin.aviso).toContain("• Netflix · Código: 4821");
  });

  it("un lead que empezó antes de T-235 (sin preguntas guardadas) sigue con las de la configuración", () => {
    const l = { ...lead(), datosPostPago: { pedido: 3, desde: ahora.toISOString(), respuestas: [] } } as Lead;
    expect(esperandoDatosPostPago(l, config, ahora)).toBe(true);
    expect(registrarDatoPostPago(l, config, "Carla")).toEqual({ tipo: "siguiente", texto: "Y un código de 4 números para su perfil 📲" });
  });
});
