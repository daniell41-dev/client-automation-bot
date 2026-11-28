import { describe, expect, it } from "vitest";
import { MAX_CATALOGO_PDF_BYTES, MAX_QR_BYTES, motivoArchivoMuyGrande } from "@/lib/archivo-subida";

describe("motivoArchivoMuyGrande", () => {
  it("dentro del tope, nada", () => {
    expect(motivoArchivoMuyGrande(9 * 1024 * 1024, MAX_CATALOGO_PDF_BYTES, "pdf")).toBeNull();
  });

  it("un PDF de 23,4 MB: dice cuánto pesa, el máximo y cómo achicarlo", () => {
    const motivo = motivoArchivoMuyGrande(23.4 * 1024 * 1024, MAX_CATALOGO_PDF_BYTES, "pdf");
    expect(motivo).toContain("23,4 MB");
    expect(motivo).toContain("10 MB");
    expect(motivo?.toLowerCase()).toContain("compr");
  });

  it("una imagen de QR de 3 MB", () => {
    expect(motivoArchivoMuyGrande(3 * 1024 * 1024, MAX_QR_BYTES, "imagen")).toContain("2 MB");
  });
});
