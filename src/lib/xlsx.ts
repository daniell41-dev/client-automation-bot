/**
 * T-180: leer un Excel (.xlsx) en el navegador, sin librerías.
 *
 * Antes la pantalla de importar pedía "guárdelo como CSV": la dueña de un
 * mayorista subió su inventario en Excel y se encontró con instrucciones de
 * Excel en vez de sus productos. Un .xlsx es un ZIP con XML adentro; aquí se
 * abre el ZIP con `DecompressionStream` (lo traen el navegador y Node) y se
 * lee la PRIMERA hoja. El resultado tiene la misma forma que `parsearCsv`, así
 * que el resto de la importación (mapeo, lectura, combinar) no cambia.
 *
 * Sin librería a propósito: la de referencia (SheetJS) ya no se publica en npm
 * con arreglos de seguridad, y para "leer una tabla de texto" alcanza con esto.
 * Límites conocidos: no lee .xls viejo ni .ods, ni evalúa fórmulas (usa el
 * último valor que Excel guardó, que es lo que la dueña ve en pantalla).
 */

import type { TablaCsv } from "@/core/catalogo/csv";

/** El archivo empieza como un ZIP ("PK\x03\x04"): es un .xlsx aunque se llame distinto. */
export function esXlsx(bytes: ArrayBuffer): boolean {
  const b = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  return b.length === 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

/* ------------------------------------------------------------------ */
/* ZIP                                                                 */
/* ------------------------------------------------------------------ */

interface EntradaZip {
  metodo: number;
  tamanoComprimido: number;
  offsetLocal: number;
}

/** El índice del ZIP (directorio central): nombre de cada archivo → dónde está. */
function indiceZip(bytes: Uint8Array): Map<string, EntradaZip> {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // El "fin del directorio central" está al final (hasta 64 KB de comentario).
  let fin = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (vista.getUint32(i, true) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error("No es un archivo de Excel válido.");
  const total = vista.getUint16(fin + 10, true);
  let p = vista.getUint32(fin + 16, true);
  const entradas = new Map<string, EntradaZip>();
  const nombres = new TextDecoder();
  for (let n = 0; n < total; n++) {
    if (vista.getUint32(p, true) !== 0x02014b50) break;
    const metodo = vista.getUint16(p + 10, true);
    const tamanoComprimido = vista.getUint32(p + 20, true);
    const largoNombre = vista.getUint16(p + 28, true);
    const largoExtra = vista.getUint16(p + 30, true);
    const largoComentario = vista.getUint16(p + 32, true);
    const offsetLocal = vista.getUint32(p + 42, true);
    const nombre = nombres.decode(bytes.subarray(p + 46, p + 46 + largoNombre));
    entradas.set(nombre, { metodo, tamanoComprimido, offsetLocal });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return entradas;
}

async function leerEntrada(bytes: Uint8Array, entrada: EntradaZip): Promise<string> {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entrada.offsetLocal;
  // Los largos del encabezado local pueden diferir de los del índice: se leen aquí.
  const inicio = o + 30 + vista.getUint16(o + 26, true) + vista.getUint16(o + 28, true);
  const datos = bytes.slice(inicio, inicio + entrada.tamanoComprimido);
  if (entrada.metodo === 0) return new TextDecoder().decode(datos);
  if (entrada.metodo !== 8) throw new Error("El Excel usa una compresión que no se puede leer.");
  const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(flujo).text();
}

/* ------------------------------------------------------------------ */
/* XML                                                                 */
/* ------------------------------------------------------------------ */

function decodificarXml(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const l = e.toLowerCase();
    if (l === "amp") return "&";
    if (l === "lt") return "<";
    if (l === "gt") return ">";
    if (l === "quot") return '"';
    if (l === "apos") return "'";
    return String.fromCodePoint(l.startsWith("#x") ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
  });
}

const atributo = (etiqueta: string, nombre: string) => etiqueta.match(new RegExp(`\\b${nombre}="([^"]*)"`))?.[1];

/** El texto de un <si> o <is>: puede venir partido en tramos con formato (<r><t>…</t></r>). */
function textoDe(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decodificarXml(m[1])).join("");
}

/** "AB12" → 27 (columna, desde 0). */
function columnaDe(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "").toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** 75000 → "75000"; 0.35000000000000003 → "0.35": como lo ve la dueña en la celda. */
function numeroComoTexto(v: string): string {
  const n = Number(v);
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : v;
}

/* ------------------------------------------------------------------ */
/* Hoja → tabla                                                        */
/* ------------------------------------------------------------------ */

/** La ruta de la primera hoja según el libro; si el libro no lo dice, la de siempre. */
function rutaPrimeraHoja(libro: string | undefined, relaciones: string | undefined): string {
  const id = libro?.match(/<sheet\b[^>]*>/)?.[0];
  const rid = id ? atributo(id, "r:id") : undefined;
  const rel = rid ? relaciones?.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`))?.[0] : undefined;
  const destino = rel ? atributo(rel, "Target") : undefined;
  if (!destino) return "xl/worksheets/sheet1.xml";
  return destino.startsWith("/") ? destino.slice(1) : `xl/${destino.replace(/^\.\//, "")}`;
}

/**
 * Lee la primera hoja del Excel como una tabla de texto. La primera fila con
 * datos son los encabezados (el inventario del mayorista traía una fila y una
 * columna vacías antes de la tabla); las columnas vacías de punta a punta se
 * quitan.
 */
export async function leerXlsx(archivo: ArrayBuffer): Promise<TablaCsv> {
  const bytes = new Uint8Array(archivo);
  const indice = indiceZip(bytes);
  const leer = async (ruta: string) => {
    const e = indice.get(ruta);
    return e ? leerEntrada(bytes, e) : undefined;
  };

  const compartidos = [...((await leer("xl/sharedStrings.xml")) ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textoDe(m[1]));
  const hoja = await leer(rutaPrimeraHoja(await leer("xl/workbook.xml"), await leer("xl/_rels/workbook.xml.rels")));
  if (!hoja) throw new Error("El Excel no tiene hojas.");

  const filas: string[][] = [];
  for (const fila of hoja.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const celdas: string[] = [];
    let siguiente = 0;
    for (const celda of fila[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = celda[1];
      const cuerpo = celda[2] ?? "";
      const ref = atributo(attrs, "r");
      const col = ref ? columnaDe(ref) : siguiente;
      siguiente = col + 1;
      const tipo = atributo(attrs, "t");
      const v = cuerpo.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let texto = "";
      if (tipo === "s") texto = v !== undefined ? compartidos[Number(v)] ?? "" : "";
      else if (tipo === "inlineStr") texto = textoDe(cuerpo);
      else if (tipo === "b") texto = v === "1" ? "SÍ" : v === "0" ? "NO" : "";
      else if (tipo === "str" || tipo === "e") texto = v !== undefined ? decodificarXml(v) : "";
      else if (v !== undefined) texto = numeroComoTexto(v);
      celdas[col] = texto.trim();
    }
    filas.push(Array.from(celdas, (c) => c ?? ""));
  }

  const conDatos = filas.filter((f) => f.some((c) => c !== ""));
  if (conDatos.length === 0) return { encabezados: [], filas: [] };
  const ancho = Math.max(...conDatos.map((f) => f.length));
  const usadas = Array.from({ length: ancho }, (_, i) => i).filter((i) => conDatos.some((f) => (f[i] ?? "") !== ""));
  const tabla = conDatos.map((f) => usadas.map((i) => f[i] ?? ""));
  return { encabezados: tabla[0], filas: tabla.slice(1) };
}
