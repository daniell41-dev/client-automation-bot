/**
 * T-232: en una tienda con mensaje de cierre, los datos los pide el mensaje de
 * la dueña. Ensayo de la demo: la IA pidió el nombre, la dirección y el pago
 * uno por uno y el mensaje nunca salió.
 */
import { describe, expect, it } from "vitest";

import { conMensajeDeCierre, sinPreguntasDeDatos, yaSeMandoMensajeCierre } from "@/core/engine/cierre-tienda";
import type { BusinessConfig } from "@/core/types";

const config = {
  pedidos: { enabled: true, pregunta: "", opciones: [], mensajeCierre: "Bella 😊, regálame los siguientes datos para enviarte {producto}. 📌 Nombre completo 📱 Teléfono 🏠 Dirección. ¿Qué forma de pago deseas? Contraentrega, anticipado, Addi o Sistecrédito." },
  services: [],
} as unknown as BusinessConfig;

describe("T-232: ¿ya salió el mensaje de cierre?", () => {
  it("lo reconoce con el producto ya puesto", () => {
    const enviado = "Listo.\n\nBella 😊, regálame los siguientes datos para enviarte 10 jean de prueba (talla 10). 📌 Nombre completo 📱 Teléfono 🏠 Dirección. ¿Qué forma de pago deseas? Contraentrega, anticipado, Addi o Sistecrédito.";
    expect(yaSeMandoMensajeCierre(config, ["Hola", enviado])).toBe(true);
    expect(yaSeMandoMensajeCierre(config, ["Hola", "¿A qué nombre te anotamos el pedido?"])).toBe(false);
  });

  it("sin mensaje de cierre configurado, nunca", () => {
    expect(yaSeMandoMensajeCierre({ services: [] } as unknown as BusinessConfig, ["Bella"])).toBe(false);
  });
});

describe("T-232: la IA pidió un dato de cierre por su cuenta", () => {
  it("las preguntas reales del ensayo se quitan y queda lo demás", () => {
    expect(
      sinPreguntasDeDatos("¡Buenísimo! 🙌 Ya te agrego las 10 unidades en talla 10 del jean de prueba por $8 c/u al mayor 👖✨. ¿A qué nombre te anotamos el pedido? 😊"),
    ).toBe("¡Buenísimo! 🙌 Ya te agrego las 10 unidades en talla 10 del jean de prueba por $8 c/u al mayor 👖✨.");
    // Sin signo de pregunta también es pedir.
    expect(sinPreguntasDeDatos("¡Muchísimas gracias, Carlos Valero! 💕 Para continuar con tu compra, por favor regálame la dirección completa con ciudad para el envío 🚚✨")).toBe(
      "¡Muchísimas gracias, Carlos Valero!",
    );
    expect(sinPreguntasDeDatos("¡Perfecto, Carlos! 💕 Ya anoté la ciudad. Para completar tus datos, ¿me regalas por favor tu teléfono de contacto y la forma de pago que prefieres? 🚚✨")).toBe(
      "¡Perfecto, Carlos! 💕 Ya anoté la ciudad.",
    );
  });

  it("otras preguntas no son datos de cierre", () => {
    expect(sinPreguntasDeDatos("¿Te gustaría llevarte esas 10 unidades? 😊")).toBeNull();
    expect(sinPreguntasDeDatos("Tenemos la talla 10. ¿Cuántas quieres?")).toBeNull();
  });
});

describe("T-232: antes del mensaje de cierre no va otra pregunta", () => {
  it("se quitan las preguntas de la IA y queda la confirmación", () => {
    const items = [{ serviceId: "x", cantidad: 10, variante: "10" }];
    expect(
      conMensajeDeCierre("¡Buenísimo! 💕 Ya te agregué las 10 unidades a $8 c/u 👖✨ ¿Aceptas que te enviemos el total con los datos de pago para cotizar el envío? 😊", config, items),
    ).toBe(
      "¡Buenísimo! 💕 Ya te agregué las 10 unidades a $8 c/u 👖✨\n\nBella 😊, regálame los siguientes datos para enviarte 10 x (talla 10). 📌 Nombre completo 📱 Teléfono 🏠 Dirección. ¿Qué forma de pago deseas? Contraentrega, anticipado, Addi o Sistecrédito.",
    );
    expect(conMensajeDeCierre("¿Te lo anoto?", config, items).startsWith("Bella")).toBe(true);
  });
});
