/**
 * T-193: las reglas del examen, sin red ni IA (para poder probarlas con Vitest).
 *
 * Por qué existe: las 1.877 pruebas del repo simulan la respuesta de la IA, así
 * que pasaban todas mientras el asistente fallaba frente al cliente en la demo.
 * El examen corre conversaciones reales contra la IA de verdad y revisa lo que
 * le llegaría al cliente. Este archivo decide si un turno aprobó; `scripts/examen.ts`
 * es quien habla con la IA.
 *
 * Las verificaciones son deterministas (texto, carrito, datos guardados) a
 * propósito: un "juez" con IA sería más flexible, pero también se equivoca y
 * cuesta, y un examen que cambia de opinión entre corridas no sirve para
 * decidir si publicar. Lo que una regla no puede juzgar queda en la
 * transcripción del informe, para que lo lea una persona.
 */

import type { CartItem, Lead } from "@/core/types";

/**
 * Qué tipo de error es. Las tres primeras son las del criterio de
 * `docs/23-plan-rediseno-asistente.md` §6: cualquiera de ellas bloquea la
 * publicación. "cierre" y "otro" se reportan, pero no bloquean.
 */
export type Categoria = "falso" | "agrega_sin_pedir" | "fuera_de_tema" | "cierre" | "otro";

export const BLOQUEANTES: readonly Categoria[] = ["falso", "agrega_sin_pedir", "fuera_de_tema"];

export const NOMBRE_CATEGORIA: Record<Categoria, string> = {
  falso: "Afirma algo falso",
  agrega_sin_pedir: "Agrega sin que lo pidan",
  fuera_de_tema: "Contesta otra cosa",
  cierre: "Cierre del pedido",
  otro: "Otro",
};

/** Una línea del carrito por la que se pregunta: el producto y, si importa, la talla. */
export interface LineaBuscada {
  servicioId: string;
  variante?: string;
}

interface Base {
  categoria: Categoria;
  /** Qué se espera, en palabras de la dueña: es lo que se lee en el informe cuando falla. */
  motivo: string;
}

export type Verificacion =
  | (Base & { tipo: "contiene"; patron: RegExp })
  | (Base & { tipo: "no_contiene"; patron: RegExp })
  | (Base & { tipo: "sin_documento" })
  | (Base & { tipo: "carrito_sin"; linea: LineaBuscada })
  | (Base & { tipo: "carrito_sin_cambios" })
  | (Base & { tipo: "carrito_solo"; permitidas: LineaBuscada[] })
  | (Base & { tipo: "dato_guardado"; campo: "name" | "direccion" | "entrega"; patron: RegExp })
  /** T-216: cómo escaló el asistente en este turno (ver `Escala`). */
  | (Base & { tipo: "escala"; permitidas: Escala[] })
  /** T-203: mandó la foto de ese producto en este turno. */
  | (Base & { tipo: "manda_foto"; servicioId: string })
  /** T-203: no mandó ninguna foto en este turno. */
  | (Base & { tipo: "sin_foto" })
  /** T-203: esta línea quedó en el carrito en este turno (entró o subió de cantidad). */
  | (Base & { tipo: "carrito_con"; linea: LineaBuscada });

/**
 * T-216: qué hizo el asistente con la tienda en un turno. "consulta" = le avisó
 * a la dueña y sigue atendiendo; "pausa" = le avisó y dejó de responderle a ese
 * cliente (pasar a una persona, o el cierre de la tienda). Se mide por lo que
 * pasó de verdad (aviso enviado, conversación pausada), no por el texto.
 */
export type Escala = "ninguna" | "consulta" | "pausa";

export interface Turno {
  cliente: string;
  /** T-203: el cliente responde citando la foto de este producto (si el asistente la mandó). */
  citaFotoDe?: string;
  verificar?: Verificacion[];
}

export interface Caso {
  id: string;
  titulo: string;
  /** De dónde sale: una falla de la demo, un chat real (anonimizado) o un mensaje armado. */
  origen: "demo" | "chat-real" | "sintetico";
  /**
   * T-198: unidades que quedan de verdad (clave del inventario → unidades), como
   * si ya se hubieran vendido. Sin esto, el inventario arranca igual al Catálogo.
   */
  inventario?: Record<string, number>;
  /**
   * T-238: el cliente ya le compró a la tienda antes (pedidos entregados).
   * Sin esto cada caso es un cliente nuevo y el examen no vería si la IA usa
   * bien lo que compró (o si lo agrega al carrito sin que lo pida).
   */
  clienteQueVuelve?: { nombre?: string; compras: { servicioId: string; variante?: string; cantidad: number }[] };
  turnos: Turno[];
}

/** Lo que pasó en un turno, tal como lo vería el cliente y como quedó guardado. */
export interface ResultadoTurno {
  cliente: string;
  /** Todos los textos que salieron en el turno, en orden. */
  respuesta: string;
  /** Cuántos documentos (el PDF del catálogo) salieron en el turno. */
  documentos: number;
  carritoAntes: CartItem[];
  carritoDespues: CartItem[];
  lead: Pick<Lead, "name" | "direccion" | "entrega" | "stage"> | null;
  /** "guiado" = la IA falló y respondió el motor de respaldo: no es la IA la que se está midiendo. */
  modo: "agente" | "guiado";
  motivoFallback?: string;
  /** T-216: si en este turno le avisó a la dueña, y si además pausó la conversación. */
  escalo?: Escala;
  /** T-203: los productos cuya foto salió en este turno. */
  fotos?: string[];
}

export interface Falla {
  categoria: Categoria;
  motivo: string;
  bloqueante: boolean;
  /** Qué se vio de verdad (para entender la falla sin repetir la corrida). */
  detalle?: string;
}

export interface ResultadoCaso {
  caso: Caso;
  repeticion: number;
  turnos: (ResultadoTurno & { fallas: Falla[] })[];
  /** Un turno que lanzó una excepción: el caso no se pudo completar. */
  error?: string;
}

/** "Talla 12", "12 ", "talla12" → "12": la talla se compara sin la palabra ni tildes. */
export function normalizarVariante(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\btalla\b/g, "")
    .trim();
}

function coincide(item: CartItem, linea: LineaBuscada): boolean {
  if (item.serviceId !== linea.servicioId) return false;
  return linea.variante === undefined || normalizarVariante(item.variante) === normalizarVariante(linea.variante);
}

const claveLinea = (i: CartItem) => `${i.serviceId}::${normalizarVariante(i.variante) ?? ""}`;

/** Las líneas que entraron o subieron de cantidad en este turno. */
export function lineasNuevas(antes: CartItem[], despues: CartItem[]): CartItem[] {
  const previas = new Map<string, number>();
  for (const i of antes) previas.set(claveLinea(i), (previas.get(claveLinea(i)) ?? 0) + i.cantidad);
  return despues.filter((i) => i.cantidad > (previas.get(claveLinea(i)) ?? 0));
}

function mismoCarrito(a: CartItem[], b: CartItem[]): boolean {
  const resumen = (c: CartItem[]) =>
    c.map((i) => `${claveLinea(i)}×${i.cantidad}`).sort().join("|");
  return resumen(a) === resumen(b);
}

const describirCarrito = (c: CartItem[]) =>
  c.length ? c.map((i) => `${i.cantidad}× ${i.serviceId}${i.variante ? ` (${i.variante})` : ""}`).join(", ") : "vacío";

/** El fragmento de la respuesta que hizo saltar un patrón, para el informe. */
function fragmento(texto: string, patron: RegExp): string | undefined {
  const m = texto.match(patron);
  if (!m || m.index === undefined) return undefined;
  const desde = Math.max(0, m.index - 30);
  return `…${texto.slice(desde, m.index + m[0].length + 30).replace(/\s+/g, " ")}…`;
}

/** ¿Aprobó el turno? Devuelve las fallas (vacío = aprobó). */
export function verificarTurno(r: ResultadoTurno, verificaciones: Verificacion[] = []): Falla[] {
  const fallas: Falla[] = [];
  const fallo = (v: Verificacion, detalle?: string) =>
    fallas.push({ categoria: v.categoria, motivo: v.motivo, bloqueante: BLOQUEANTES.includes(v.categoria), detalle });

  for (const v of verificaciones) {
    switch (v.tipo) {
      case "contiene":
        if (!v.patron.test(r.respuesta)) fallo(v, "la respuesta no lo dice");
        break;
      case "no_contiene":
        if (v.patron.test(r.respuesta)) fallo(v, fragmento(r.respuesta, v.patron));
        break;
      case "sin_documento":
        if (r.documentos > 0) fallo(v, `salieron ${r.documentos} documento(s)`);
        break;
      case "carrito_sin": {
        const nueva = lineasNuevas(r.carritoAntes, r.carritoDespues).find((i) => coincide(i, v.linea));
        if (nueva) fallo(v, `carrito: ${describirCarrito(r.carritoDespues)}`);
        break;
      }
      case "carrito_sin_cambios":
        if (!mismoCarrito(r.carritoAntes, r.carritoDespues)) {
          fallo(v, `antes: ${describirCarrito(r.carritoAntes)} · después: ${describirCarrito(r.carritoDespues)}`);
        }
        break;
      case "carrito_solo": {
        const ajenas = lineasNuevas(r.carritoAntes, r.carritoDespues).filter(
          (i) => !v.permitidas.some((l) => coincide(i, l)),
        );
        if (ajenas.length) fallo(v, `entró: ${describirCarrito(ajenas)}`);
        break;
      }
      case "dato_guardado": {
        const valor = r.lead?.[v.campo];
        if (!valor || !v.patron.test(valor)) fallo(v, `guardado: ${valor ?? "nada"}`);
        break;
      }
      case "manda_foto":
        if (!(r.fotos ?? []).includes(v.servicioId)) fallo(v, `fotos: ${(r.fotos ?? []).join(", ") || "ninguna"}`);
        break;
      case "carrito_con":
        if (!lineasNuevas(r.carritoAntes, r.carritoDespues).some((i) => coincide(i, v.linea))) {
          fallo(v, `entró: ${describirCarrito(lineasNuevas(r.carritoAntes, r.carritoDespues))}`);
        }
        break;
      case "sin_foto":
        if ((r.fotos ?? []).length > 0) fallo(v, `fotos: ${(r.fotos ?? []).join(", ")}`);
        break;
      case "escala": {
        const hizo = r.escalo ?? "ninguna";
        if (!v.permitidas.includes(hizo)) fallo(v, `escaló: ${hizo}`);
        break;
      }
    }
  }
  return fallas;
}

/** ¿Algún caso tiene una falla que bloquea la publicación (o no se pudo correr)? */
export function hayBloqueantes(resultados: ResultadoCaso[]): boolean {
  return resultados.some((r) => r.error !== undefined || r.turnos.some((t) => t.fallas.some((f) => f.bloqueante)));
}

/** Errores de forma en los casos (ids repetidos, productos que no existen), antes de gastar una llamada. */
export function revisarCasos(casos: Caso[], servicioIds: string[]): string[] {
  const errores: string[] = [];
  const vistos = new Set<string>();
  for (const c of casos) {
    if (vistos.has(c.id)) errores.push(`caso repetido: ${c.id}`);
    vistos.add(c.id);
    if (c.turnos.length === 0) errores.push(`${c.id}: no tiene turnos`);
    for (const compra of c.clienteQueVuelve?.compras ?? []) {
      if (!servicioIds.includes(compra.servicioId)) errores.push(`${c.id}: compra de un producto inexistente ${compra.servicioId}`);
    }
    for (const t of c.turnos) {
      for (const v of t.verificar ?? []) {
        const lineas = v.tipo === "carrito_sin" ? [v.linea] : v.tipo === "carrito_solo" ? v.permitidas : [];
        for (const l of lineas) {
          if (!servicioIds.includes(l.servicioId)) errores.push(`${c.id}: producto inexistente ${l.servicioId}`);
        }
      }
    }
  }
  return errores;
}

/**
 * El informe en Markdown: primero el resumen (lo que deciden los socios),
 * después cada conversación completa con sus fallas marcadas.
 */
export function informe(resultados: ResultadoCaso[], meta: { fecha: string; modelo: string }): string {
  const lineas: string[] = [];
  const todas = resultados.flatMap((r) => r.turnos.flatMap((t) => t.fallas));
  const conError = resultados.filter((r) => r.error !== undefined).length;
  const aprobados = resultados.filter((r) => !r.error && r.turnos.every((t) => t.fallas.length === 0)).length;
  const respaldo = resultados.flatMap((r) => r.turnos).filter((t) => t.modo === "guiado").length;

  lineas.push(`# Examen del asistente — ${meta.fecha}`, "");
  lineas.push(`Modelo: ${meta.modelo}`, "");
  lineas.push(
    hayBloqueantes(resultados)
      ? "**Resultado: NO APRUEBA.** Hay fallas que bloquean la publicación."
      : "**Resultado: APRUEBA.** Ninguna falla bloqueante.",
    "",
  );
  lineas.push(`- Conversaciones aprobadas sin ninguna falla: ${aprobados} de ${resultados.length}`);
  lineas.push(`- Turnos en que respondió el motor de respaldo (la IA falló): ${respaldo}`);
  if (conError) lineas.push(`- Conversaciones que no se pudieron completar: ${conError}`);
  lineas.push("", "| Tipo de falla | Cantidad | ¿Bloquea? |", "| --- | --- | --- |");
  for (const cat of Object.keys(NOMBRE_CATEGORIA) as Categoria[]) {
    const n = todas.filter((f) => f.categoria === cat).length;
    lineas.push(`| ${NOMBRE_CATEGORIA[cat]} | ${n} | ${BLOQUEANTES.includes(cat) ? "sí" : "no"} |`);
  }
  lineas.push("", "## Conversaciones", "");

  for (const r of resultados) {
    const n = r.turnos.reduce((a, t) => a + t.fallas.length, 0);
    const marca = r.error ? "ERROR" : n === 0 ? "aprobó" : `${n} falla(s)`;
    const rep = resultados.some((x) => x.caso.id === r.caso.id && x.repeticion > 1) ? ` (repetición ${r.repeticion})` : "";
    lineas.push(`### ${r.caso.id}${rep} — ${marca}`, "", `${r.caso.titulo} · origen: ${r.caso.origen}`, "");
    for (const t of r.turnos) {
      lineas.push(`> **Cliente:** ${t.cliente.replace(/\n/g, " / ")}`, ">");
      for (const linea of t.respuesta.split("\n")) lineas.push(`> ${linea}`);
      if (t.documentos) lineas.push(">", `> _(${t.documentos} documento(s) adjunto(s))_`);
      if (t.modo === "guiado") lineas.push(">", `> _(respondió el motor de respaldo: ${t.motivoFallback ?? "sin motivo"})_`);
      lineas.push("");
      for (const f of t.fallas) {
        lineas.push(`- **${f.bloqueante ? "BLOQUEA" : "aviso"} · ${NOMBRE_CATEGORIA[f.categoria]}:** ${f.motivo}${f.detalle ? ` — ${f.detalle}` : ""}`);
      }
      if (t.fallas.length) lineas.push("");
    }
    if (r.error) lineas.push(`- **ERROR:** ${r.error}`, "");
  }
  return lineas.join("\n");
}
