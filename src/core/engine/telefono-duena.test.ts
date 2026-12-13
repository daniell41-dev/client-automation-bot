import { describe, expect, it } from "vitest";
import { esLaDuena, limpiarTelefono, tieneCodigoDePais } from "@/core/engine/telefono-duena";

describe("esLaDuena (T-173)", () => {
  it("el mismo número escrito de cualquier forma es la dueña", () => {
    for (const guardado of ["573001112233", "+57 300 1112233", "+57 300-111-2233", "(+57) 3001112233"]) {
      expect(esLaDuena("573001112233", guardado), guardado).toBe(true);
    }
  });

  it("guardado sin el código del país también cuenta (la dueña escribe «3001112233»)", () => {
    expect(esLaDuena("573001112233", "3001112233")).toBe(true);
    expect(esLaDuena("584125550101", "04125550101")).toBe(true); // Venezuela, con el 0 de adelante
  });

  it("otro número no es la dueña, aunque se parezca", () => {
    expect(esLaDuena("573001112234", "573001112233")).toBe(false);
    expect(esLaDuena("573001112233", "")).toBe(false);
    expect(esLaDuena("573001112233", undefined)).toBe(false);
    expect(esLaDuena("573001112233", "1112233")).toBe(false); // muy corto para comparar
  });
});

describe("limpiarTelefono (T-173)", () => {
  it("guarda solo los dígitos", () => {
    expect(limpiarTelefono("+57 300 111-2233")).toBe("573001112233");
    expect(limpiarTelefono("   ")).toBeUndefined();
    expect(limpiarTelefono(undefined)).toBeUndefined();
  });
});

describe("tieneCodigoDePais (T-236)", () => {
  it("acepta números con el código del país, como los manda WhatsApp", () => {
    for (const n of ["573138306315", "+57 313 830 6315", "584125550101", "13055550101"]) {
      expect(tieneCodigoDePais(n), n).toBe(true);
    }
  });

  it("rechaza el número sin código del país: a ese número Meta no entrega nada", () => {
    // El caso real: el aviso de los datos del perfil nunca llegó.
    expect(tieneCodigoDePais("3138306315")).toBe(false);
    // Venezuela con el 0 de las llamadas nacionales.
    expect(tieneCodigoDePais("04125550101")).toBe(false);
    expect(tieneCodigoDePais("1234567890123456")).toBe(false);
    expect(tieneCodigoDePais("")).toBe(false);
    expect(tieneCodigoDePais(undefined)).toBe(false);
  });
});
