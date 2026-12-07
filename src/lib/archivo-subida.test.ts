import { describe, expect, it } from "vitest";
import {
  avisoArchivoPesado,
  MAX_CATALOGO_PDF_BYTES,
  MAX_QR_BYTES,
  motivoArchivoMuyGrande,
  rutaCatalogoValida,
  totalDeContentRange,
} from "@/lib/archivo-subida";

describe("motivoArchivoMuyGrande", () => {
  it("T-158: el catálogo de 24 MB del mayorista entra (tope 30 MB)", () => {
    expect(motivoArchivoMuyGrande(24 * 1024 * 1024, MAX_CATALOGO_PDF_BYTES, "pdf")).toBeNull();
  });

  it("un PDF de 41,5 MB: dice cuánto pesa, el máximo y cómo achicarlo", () => {
    const motivo = motivoArchivoMuyGrande(41.5 * 1024 * 1024, MAX_CATALOGO_PDF_BYTES, "pdf");
    expect(motivo).toContain("41,5 MB");
    expect(motivo).toContain("30 MB");
    expect(motivo?.toLowerCase()).toContain("compr");
  });

  it("una imagen de QR de 3 MB", () => {
    expect(motivoArchivoMuyGrande(3 * 1024 * 1024, MAX_QR_BYTES, "imagen")).toContain("2 MB");
  });
});

describe("avisoArchivoPesado (T-158)", () => {
  it("entre 10 y 30 MB avisa sin bloquear; fuera de ese rango, nada", () => {
    expect(avisoArchivoPesado(24 * 1024 * 1024)).toContain("24 MB");
    expect(avisoArchivoPesado(5 * 1024 * 1024)).toBeNull();
    expect(avisoArchivoPesado(40 * 1024 * 1024)).toBeNull(); // eso lo bloquea motivoArchivoMuyGrande
  });
});

describe("rutaCatalogoValida (T-158)", () => {
  it("solo la carpeta del propio negocio y con el nombre que firma el servidor", () => {
    expect(rutaCatalogoValida("neg-1/catalogo-1732800000000.pdf", "neg-1")).toBe(true);
    expect(rutaCatalogoValida("neg-2/catalogo-1732800000000.pdf", "neg-1")).toBe(false);
    expect(rutaCatalogoValida("neg-1/../neg-2/catalogo-1.pdf", "neg-1")).toBe(false);
    expect(rutaCatalogoValida("neg-1/otra-cosa.pdf", "neg-1")).toBe(false);
  });
});

describe("totalDeContentRange", () => {
  it("lee el tamaño total", () => {
    expect(totalDeContentRange("bytes 0-4/25165824")).toBe(25165824);
    expect(totalDeContentRange(null)).toBeNull();
  });
});

describe("rutaFotoValida (T-203)", () => {
  it("solo una foto de ESTE negocio con el nombre que firma el servidor", async () => {
    const { rutaFotoValida } = await import("@/lib/archivo-subida");
    expect(rutaFotoValida("neg-1/foto-1732800000000.jpg", "neg-1")).toBe(true);
    expect(rutaFotoValida("neg-2/foto-1732800000000.jpg", "neg-1")).toBe(false);
    expect(rutaFotoValida("neg-1/../neg-2/foto-1.jpg", "neg-1")).toBe(false);
    expect(rutaFotoValida("neg-1/catalogo-1.pdf", "neg-1")).toBe(false);
  });
});
