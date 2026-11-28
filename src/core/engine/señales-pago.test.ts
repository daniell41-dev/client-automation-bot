import { describe, expect, it } from "vitest";
import { calcularSeñalesPago } from "@/core/engine/señales-pago";
import type { PaymentReceiptDescription } from "@/core/ai/payment-receipt-schema";

const ahora = new Date("2026-09-16T12:00:00.000Z");
const pedido = { total: 45000 };

function comprobante(overrides: Partial<PaymentReceiptDescription> = {}): PaymentReceiptDescription {
  return {
    banco: "nequi",
    referencia: "M12345678",
    monto: 45000,
    moneda: "COP",
    fechaISO: "2026-09-16T11:55:00.000Z", // 5 min antes, dentro de lo normal
    telefonoDestino: "3001112233",
    legible: "completo",
    ...overrides,
  };
}

describe("calcularSeñalesPago — caso limpio", () => {
  it("sin nada raro, no devuelve ninguna señal", () => {
    const señales = calcularSeñalesPago(
      comprobante(),
      pedido,
      { telefonoDestino: "3001112233", comprobantesPrevios: [] },
      "57300000000",
      ahora,
    );
    expect(señales).toEqual([]);
  });
});

describe("calcularSeñalesPago — referencia repetida", () => {
  it("la misma referencia usada antes en el negocio dispara señal alta", () => {
    const señales = calcularSeñalesPago(
      comprobante({ referencia: "M12345678" }),
      pedido,
      {
        comprobantesPrevios: [
          { referencia: "M12345678", contacto: "57399999999", creadoEn: "2026-09-10T10:00:00.000Z" },
        ],
      },
      "57300000000",
      ahora,
    );
    expect(señales).toContainEqual(
      expect.objectContaining({ tipo: "referencia_repetida", nivel: "alta" }),
    );
  });

  it("una referencia nueva no dispara nada", () => {
    const señales = calcularSeñalesPago(
      comprobante({ referencia: "NUEVA-1" }),
      pedido,
      { comprobantesPrevios: [{ referencia: "OTRA", contacto: "x", creadoEn: ahora.toISOString() }] },
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "referencia_repetida")).toBe(false);
  });
});

describe("calcularSeñalesPago — monto distinto", () => {
  it("el monto del comprobante no coincide con el total del pedido", () => {
    const señales = calcularSeñalesPago(
      comprobante({ monto: 30000 }),
      { total: 45000 },
      {},
      "57300000000",
      ahora,
    );
    expect(señales).toContainEqual(expect.objectContaining({ tipo: "monto_distinto", nivel: "media" }));
  });

  it("sin monto en el comprobante, no se puede comparar y no dispara nada", () => {
    const señales = calcularSeñalesPago(
      comprobante({ monto: undefined }),
      pedido,
      {},
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "monto_distinto")).toBe(false);
  });
  it("T-66: el segundo comprobante se compara contra lo que faltaba, no contra el total", () => {
    const señales = calcularSeñalesPago(
      comprobante({ monto: 30000 }),
      { total: 45000, pagadoAntes: 15000 },
      {},
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "monto_distinto")).toBe(false);
  });

  it("T-66: si el segundo tampoco alcanza, la señal dice cuánto faltaba y cuánto ya había pagado", () => {
    const señales = calcularSeñalesPago(
      comprobante({ monto: 10000 }),
      { total: 45000, pagadoAntes: 15000 },
      {},
      "57300000000",
      ahora,
    );
    expect(señales.find((s) => s.tipo === "monto_distinto")?.detalle).toBe(
      "El comprobante dice 10000, faltaban 30000 (ya había pagado 15000 de 45000).",
    );
  });
});

describe("calcularSeñalesPago — destino no coincide", () => {
  it("el teléfono destino del comprobante no es el registrado del negocio", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "3009998877" }),
      pedido,
      { telefonoDestino: "3001112233" },
      "57300000000",
      ahora,
    );
    expect(señales).toContainEqual(
      expect.objectContaining({ tipo: "destino_no_coincide", nivel: "alta" }),
    );
  });

  it("T-45: con varias cuentas, pagarle a cualquiera de ellas no es señal", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "300 999 8877" }),
      pedido,
      { destinos: ["3001112233", "3009998877"] },
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "destino_no_coincide")).toBe(false);
  });

  it("T-45: si no coincide con ninguna de las cuentas, sí es señal", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "3105550000" }),
      pedido,
      { destinos: ["3001112233", "3009998877"] },
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "destino_no_coincide")).toBe(true);
  });

  it("T-153: un número de cuenta de destino que no es de ninguna cuenta del negocio, también", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: undefined, cuentaDestino: "0105 0000 1111 2222 3333" }),
      pedido,
      { cuentas: [{ entidad: "Banesco", tipo: "corriente", numero: "0134 0000 88888 9991234" }] },
      "57300000000",
      ahora,
    );
    expect(señales).toEqual([expect.objectContaining({ tipo: "destino_no_coincide", nivel: "alta" })]);
  });

  it("T-153: si el número de cuenta sí es del negocio, no hay señal", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: undefined, cuentaDestino: "****1234" }),
      pedido,
      { cuentas: [{ entidad: "Banesco", tipo: "corriente", numero: "0134 0000 88888 9991234" }] },
      "57300000000",
      ahora,
    );
    expect(señales).toEqual([]);
  });

  it("sin telefonoDestino registrado por el negocio, no se puede comparar", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "3009998877" }),
      pedido,
      {},
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "destino_no_coincide")).toBe(false);
  });
});

describe("calcularSeñalesPago — fecha vieja", () => {
  it("un comprobante de hace más de 24h dispara señal media", () => {
    const señales = calcularSeñalesPago(
      comprobante({ fechaISO: "2026-09-14T10:00:00.000Z" }), // 2 días antes
      pedido,
      {},
      "57300000000",
      ahora,
    );
    expect(señales).toContainEqual(expect.objectContaining({ tipo: "fecha_vieja", nivel: "media" }));
  });
});

describe("calcularSeñalesPago — fecha futura", () => {
  it("un comprobante con fecha futura dispara señal alta", () => {
    const señales = calcularSeñalesPago(
      comprobante({ fechaISO: "2026-09-16T13:00:00.000Z" }), // 1h en el futuro
      pedido,
      {},
      "57300000000",
      ahora,
    );
    expect(señales).toContainEqual(expect.objectContaining({ tipo: "fecha_futura", nivel: "alta" }));
  });

  it("una diferencia de pocos minutos (reloj) no cuenta como futura", () => {
    const señales = calcularSeñalesPago(
      comprobante({ fechaISO: "2026-09-16T12:02:00.000Z" }), // 2 min en el futuro
      pedido,
      {},
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "fecha_futura")).toBe(false);
  });
});

describe("calcularSeñalesPago — ráfaga", () => {
  it("2+ comprobantes del mismo cliente en los últimos 10 minutos disparan ráfaga", () => {
    const señales = calcularSeñalesPago(
      comprobante(),
      pedido,
      {
        comprobantesPrevios: [
          { contacto: "57300000000", creadoEn: "2026-09-16T11:53:00.000Z" },
          { contacto: "57300000000", creadoEn: "2026-09-16T11:57:00.000Z" },
        ],
      },
      "57300000000",
      ahora,
    );
    expect(señales).toContainEqual(expect.objectContaining({ tipo: "rafaga", nivel: "media" }));
  });

  it("comprobantes de OTRO cliente no cuentan para la ráfaga", () => {
    const señales = calcularSeñalesPago(
      comprobante(),
      pedido,
      {
        comprobantesPrevios: [
          { contacto: "57399999999", creadoEn: "2026-09-16T11:58:00.000Z" },
          { contacto: "57399999999", creadoEn: "2026-09-16T11:59:00.000Z" },
        ],
      },
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "rafaga")).toBe(false);
  });

  it("comprobantes fuera de la ventana de 10 minutos no cuentan", () => {
    const señales = calcularSeñalesPago(
      comprobante(),
      pedido,
      {
        comprobantesPrevios: [
          { contacto: "57300000000", creadoEn: "2026-09-16T10:00:00.000Z" },
          { contacto: "57300000000", creadoEn: "2026-09-16T09:00:00.000Z" },
        ],
      },
      "57300000000",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "rafaga")).toBe(false);
  });
});

describe("calcularSeñalesPago — nunca rechaza por sí sola", () => {
  it("puede devolver varias señales a la vez, todas informativas (nivel, nunca un booleano de rechazo)", () => {
    const señales = calcularSeñalesPago(
      comprobante({ monto: 1000, telefonoDestino: "0000000000", referencia: "DUP" }),
      pedido,
      {
        telefonoDestino: "3001112233",
        comprobantesPrevios: [{ referencia: "DUP", contacto: "x", creadoEn: "2026-01-01T00:00:00.000Z" }],
      },
      "57300000000",
      ahora,
    );
    expect(señales.length).toBeGreaterThan(1);
    for (const s of señales) {
      expect(["alta", "media", "baja"]).toContain(s.nivel);
    }
  });
});

describe("calcularSeñalesPago — normalización (T-33)", () => {
  it("la misma referencia escrita distinto cuenta como repetida", () => {
    const señales = calcularSeñalesPago(
      comprobante({ referencia: "m 1234-5678" }),
      pedido,
      { comprobantesPrevios: [{ referencia: "M12345678", contacto: "otro", creadoEn: "2026-09-15T10:00:00.000Z" }] },
      "57300000000",
      ahora,
    );
    expect(señales.map((s) => s.tipo)).toContain("referencia_repetida");
  });

  it("el mismo destino con indicativo o espacios NO dispara 'destino no coincide'", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "+57 300 111 2233" }),
      pedido,
      { telefonoDestino: "3001112233", comprobantesPrevios: [] },
      "57300000000",
      ahora,
    );
    expect(señales).toEqual([]);
  });

  it("un destino enmascarado no se compara (sin alarma falsa)", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "***2233" }),
      pedido,
      { telefonoDestino: "3009998877", comprobantesPrevios: [] },
      "57300000000",
      ahora,
    );
    expect(señales).toEqual([]);
  });

  it("un destino distinto de verdad sí dispara la señal", () => {
    const señales = calcularSeñalesPago(
      comprobante({ telefonoDestino: "+57 311 000 0000" }),
      pedido,
      { telefonoDestino: "3001112233", comprobantesPrevios: [] },
      "57300000000",
      ahora,
    );
    expect(señales.map((s) => s.tipo)).toEqual(["destino_no_coincide"]);
  });
});

describe("calcularSeñalesPago — moneda del pedido (T-165)", () => {
  const usd = { total: 10, moneda: "USD" };
  const sinNbsp = (t: string | undefined) => t?.replace(/\u00a0/g, " ");

  it("comprobante en la misma moneda y por el total: nada que avisar", () => {
    const señales = calcularSeñalesPago(comprobante({ monto: 10, moneda: "USD" }), usd, {}, "584125550101", ahora);
    expect(señales.some((s) => s.tipo === "monto_distinto" || s.tipo === "moneda_distinta")).toBe(false);
  });

  it("dólares y USDT se toman como la misma moneda (el modelo los confunde y la dueña cobra igual)", () => {
    const señales = calcularSeñalesPago(comprobante({ monto: 10, moneda: "USDT" }), usd, {}, "584125550101", ahora);
    expect(señales.some((s) => s.tipo === "monto_distinto" || s.tipo === "moneda_distinta")).toBe(false);
  });

  it("comprobante en otra moneda: avisa la moneda distinta con los dos montos, y no un «monto distinto» sin sentido", () => {
    const señales = calcularSeñalesPago(comprobante({ monto: 3850, moneda: "VES" }), usd, {}, "584125550101", ahora);
    expect(señales.some((s) => s.tipo === "monto_distinto")).toBe(false);
    const s = señales.find((x) => x.tipo === "moneda_distinta");
    expect(s?.nivel).toBe("media");
    expect(sinNbsp(s?.detalle)).toBe("El comprobante está en Bs. 3.850 y el pedido es en US$ 10: revise en qué moneda le pagaron.");
  });

  it("con la moneda del pedido, el monto distinto se escribe con su moneda y sus centavos", () => {
    const señales = calcularSeñalesPago(comprobante({ monto: 9.5, moneda: "USD" }), usd, {}, "584125550101", ahora);
    expect(sinNbsp(señales.find((s) => s.tipo === "monto_distinto")?.detalle)).toBe("El comprobante dice US$ 9,50, el pedido es US$ 10.");
  });

  it("centavos que suman bien no disparan «monto distinto» por un error de redondeo", () => {
    const señales = calcularSeñalesPago(
      comprobante({ monto: 0.2, moneda: "USDT" }),
      { total: 0.3, pagadoAntes: 0.1, moneda: "USDT" },
      {},
      "584125550101",
      ahora,
    );
    expect(señales.some((s) => s.tipo === "monto_distinto")).toBe(false);
  });

  it("sin moneda en el comprobante, se compara solo el monto", () => {
    const señales = calcularSeñalesPago(comprobante({ monto: 10, moneda: undefined }), usd, {}, "584125550101", ahora);
    expect(señales).toEqual([]);
  });

  it("sin moneda del pedido (negocio de una sola moneda) no se compara la moneda, como antes de T-165", () => {
    // Un Nequi muestra "$": si el modelo lo lee como USD, un negocio en pesos
    // no debe recibir una alarma falsa.
    const señales = calcularSeñalesPago(comprobante({ monto: 45000, moneda: "USD" }), { total: 45000 }, {}, "573000000000", ahora);
    expect(señales.some((s) => s.tipo === "moneda_distinta")).toBe(false);
  });
});
