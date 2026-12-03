/**
 * T-180: lector de Excel. El archivo de prueba lo generó openpyxl (como lo
 * guarda Excel: ZIP con deflate, textos compartidos, una celda de error) con
 * datos inventados y la forma del inventario real: una fila y una columna
 * vacías antes de la tabla, y una fila "#N/A".
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { esXlsx, leerXlsx } from "@/lib/xlsx";
import { detectarFormato, leerProductos, mapeoDeFormato, type MapeoColumnas } from "@/core/catalogo/importar";

const buf = readFileSync(join(__dirname, "__fixtures__", "inventario-prueba.xlsx"));
const archivo = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

describe("leerXlsx (T-180)", () => {
  it("reconoce un Excel por su contenido, no por el nombre", () => {
    expect(esXlsx(archivo)).toBe(true);
    expect(esXlsx(new TextEncoder().encode("Referencia;Nombre;Precio").buffer as ArrayBuffer)).toBe(false);
  });

  it("lee la primera hoja: la primera fila con datos son los encabezados y se quitan las columnas vacías", async () => {
    const t = await leerXlsx(archivo);
    expect(t.encabezados).toEqual(["Código", "Producto", "Talla", "Precio", "Existencias", "Peso (kg)", "Mostrar", "Precio mayor (6 a 11)", "Nota"]);
    expect(t.filas).toHaveLength(3);
  });

  it("los textos, números, decimales, sí/no y errores salen como se ven en Excel", async () => {
    const t = await leerXlsx(archivo);
    expect(t.filas[0]).toEqual(["J1", "Jean recto & clásico", "6", "0", "0", "0.35", "SÍ", "0", "línea 1"]);
    expect(t.filas[1][3]).toBe("80000");
    expect(t.filas[1][8]).toBe("");
    expect(t.filas[2].slice(0, 2)).toEqual(["#N/A", "#N/A"]);
  });

  it("de punta a punta: el Excel entra a la importación igual que un CSV", async () => {
    const t = await leerXlsx(archivo);
    const mapeo = mapeoDeFormato(detectarFormato(t.encabezados), t.encabezados, [6]) as MapeoColumnas;
    const r = leerProductos(t.encabezados, t.filas, mapeo);
    expect(r.productos).toHaveLength(1);
    expect(r.productos[0]).toMatchObject({ referencia: "J1", price: 80000, stock: 2, stockPorOpcion: { "6": 0, "8": 2 }, preciosMayor: [60000] });
  });

  it("un archivo que no es un Excel válido da error (la pantalla lo avisa)", async () => {
    const roto = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]).buffer as ArrayBuffer;
    await expect(leerXlsx(roto)).rejects.toThrow();
  });
});
