import { describe, expect, it } from "vitest";
import {
  buildPaymentReceiptPrompt,
  parsePaymentReceipt,
} from "@/core/ai/payment-receipt-prompt";

describe("buildPaymentReceiptPrompt", () => {
  it("prohíbe explícitamente opinar sobre la validez del pago (§1.6, no negociable)", () => {
    const prompt = buildPaymentReceiptPrompt().toLowerCase();
    expect(prompt).toMatch(/no opinas|nunca verifica|no verificas/);
    expect(prompt).toContain("json");
  });

  it("T-165: acepta dólares y USDT (Zelle, Binance) y avisa que el $ de Nequi son pesos", () => {
    const prompt = buildPaymentReceiptPrompt();
    expect(prompt).toContain('"COP"|"VES"|"USD"|"USDT"');
    expect(prompt).toContain("Binance");
    expect(prompt).toContain("Zelle");
    expect(prompt).toMatch(/Nequi[\s\S]*pesos/);
  });
});

describe("parsePaymentReceipt", () => {
  it("parsea una captura de Nequi completa", () => {
    const raw = JSON.stringify({
      banco: "nequi",
      referencia: "M12345678",
      monto: 45000,
      moneda: "COP",
      fechaISO: "2026-09-15T19:14:00.000Z",
      telefonoDestino: "3001112233",
      nombreDestino: "Laura Pérez",
      legible: "completo",
    });
    expect(parsePaymentReceipt(raw)).toEqual({
      banco: "nequi",
      referencia: "M12345678",
      monto: 45000,
      moneda: "COP",
      fechaISO: "2026-09-15T19:14:00.000Z",
      telefonoDestino: "3001112233",
      nombreDestino: "Laura Pérez",
      legible: "completo",
    });
  });

  it("parsea una captura de Bancolombia con solo algunos datos (parcial)", () => {
    const raw = JSON.stringify({
      banco: "bancolombia",
      monto: 12000,
      moneda: "COP",
      legible: "parcial",
    });
    const result = parsePaymentReceipt(raw);
    expect(result?.legible).toBe("parcial");
    expect(result?.referencia).toBeUndefined();
  });

  it("parsea una captura de Pago Móvil (Venezuela) en VES", () => {
    const raw = JSON.stringify({
      banco: "mercantil",
      referencia: "998877",
      monto: 350,
      moneda: "VES",
      legible: "completo",
    });
    expect(parsePaymentReceipt(raw)?.moneda).toBe("VES");
  });

  it("T-165: parsea un pago de Binance en USDT y uno de Zelle en dólares, con centavos", () => {
    const binance = parsePaymentReceipt(JSON.stringify({ banco: "Binance", monto: 10.5, moneda: "USDT", legible: "completo" }));
    expect(binance?.moneda).toBe("USDT");
    expect(binance?.monto).toBe(10.5);
    expect(parsePaymentReceipt(JSON.stringify({ banco: "Zelle", monto: 10, moneda: "USD", legible: "parcial" }))?.moneda).toBe("USD");
  });

  it("T-165: una moneda escrita a la venezolana («Bs.») se entiende como bolívares", () => {
    expect(parsePaymentReceipt(JSON.stringify({ monto: 3850, moneda: "Bs.", legible: "parcial" }))?.moneda).toBe("VES");
  });

  it("T-165: una moneda desconocida no tumba la lectura: el comprobante llega a la dueña sin la moneda", () => {
    // Antes, un "EUR" (o un "USD" cuando solo se aceptaban COP/VES) hacía
    // fallar el parseo entero y al cliente le llegaba "no pude leer bien".
    const r = parsePaymentReceipt(JSON.stringify({ referencia: "X1", monto: 10, moneda: "EUR", legible: "completo" }));
    expect(r).not.toBeNull();
    expect(r?.moneda).toBeUndefined();
    expect(r?.referencia).toBe("X1");
  });

  it("una captura ilegible no trae ningún dato aprovechable", () => {
    const raw = JSON.stringify({ legible: "ilegible" });
    expect(parsePaymentReceipt(raw)).toEqual({ legible: "ilegible" });
  });

  it("acepta que venga envuelta en fences de markdown", () => {
    const raw = ["```json", JSON.stringify({ legible: "ilegible" }), "```"].join("\n");
    expect(parsePaymentReceipt(raw)?.legible).toBe("ilegible");
  });

  it("devuelve null si no es JSON", () => {
    expect(parsePaymentReceipt("esto no es json")).toBeNull();
  });

  it("devuelve null si falta el campo obligatorio 'legible'", () => {
    expect(parsePaymentReceipt(JSON.stringify({ banco: "nequi" }))).toBeNull();
  });

  it("devuelve null si 'legible' no es uno de los tres valores válidos", () => {
    expect(parsePaymentReceipt(JSON.stringify({ legible: "seguro" }))).toBeNull();
  });

  it("devuelve null ante una cadena vacía", () => {
    expect(parsePaymentReceipt("")).toBeNull();
  });
});

describe("parsePaymentReceipt — texto alrededor del JSON (T-188)", () => {
  it("acepta una frase antes y después del objeto", () => {
    const raw = 'Aquí está la lectura del comprobante:\n{"banco":"bancolombia","monto":80,"moneda":"COP","legible":"completo"}\nEspero que sirva.';
    expect(parsePaymentReceipt(raw)).toMatchObject({ banco: "bancolombia", monto: 80, legible: "completo" });
  });
});
