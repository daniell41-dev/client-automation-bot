/**
 * T-193: el examen del asistente contra la IA REAL (`pnpm examen`).
 *
 * Corre cada conversación de `scripts/examen/casos.ts` por el mismo motor que
 * usa el webhook (`handleIncoming`), con la tienda inventada de
 * `scripts/examen/negocio.ts`, y revisa lo que le llegaría al cliente. Al
 * final escribe un informe en Markdown y sale con código 1 si hay una falla
 * que bloquea la publicación (`docs/23-plan-rediseno-asistente.md` §6).
 *
 *   pnpm examen                       → todos los casos, una vez
 *   pnpm examen --caso demo-2-tela-sin-dato
 *   pnpm examen --repeticiones 3      → la IA no responde igual cada vez: un
 *                                       caso aprueba solo si aprueba en todas
 *   pnpm examen --salida informe.md   → dónde escribir el informe
 *
 * GASTA CRÉDITO DE IA: cada turno es una llamada (o más) al proveedor. Por eso
 * no corre en `pnpm test` ni en CI; se corre a mano, avisando antes a los
 * socios. Necesita las mismas variables que producción (`GEMINI_API_KEY`,
 * `GEMINI_MODEL`, …) en `.env.local` o en el entorno.
 *
 * Nada de esto toca la base de datos: leads, sesiones e inventario viven en
 * memoria o en una carpeta temporal que se borra al terminar.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { createLLMProvider } from "@/core/ai/factory";
import { parseBusinessConfig } from "@/core/config-schema";

import { CASOS } from "./examen/casos";
import { correrCaso } from "./examen/correr";
import { hayBloqueantes, informe, revisarCasos } from "./examen/lib";
import type { ResultadoCaso } from "./examen/lib";
import { NEGOCIO_EXAMEN } from "./examen/negocio";
import { loadEnvLocal } from "./load-env";

interface Opciones {
  caso?: string;
  repeticiones: number;
  salida?: string;
}

function leerOpciones(argv: string[]): Opciones {
  const o: Opciones = { repeticiones: 1 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--caso") o.caso = argv[++i];
    else if (argv[i] === "--repeticiones") o.repeticiones = Math.max(1, Number(argv[++i]) || 1);
    else if (argv[i] === "--salida") o.salida = argv[++i];
  }
  return o;
}

async function main(): Promise<void> {
  loadEnvLocal();
  const opciones = leerOpciones(process.argv.slice(2));

  // La tienda de examen pasa por el mismo Zod que un negocio real (regla 5):
  // si el esquema cambia y ella no, el examen mediría una config imposible.
  const config = parseBusinessConfig(NEGOCIO_EXAMEN);
  if (!config) throw new Error("La tienda de examen no pasa businessConfigSchema: corregir scripts/examen/negocio.ts");

  const errores = revisarCasos(CASOS, config.services.map((s) => s.id));
  if (errores.length) throw new Error(`Casos mal armados:\n- ${errores.join("\n- ")}`);

  const casos = opciones.caso ? CASOS.filter((c) => c.id === opciones.caso) : CASOS;
  if (casos.length === 0) throw new Error(`No existe el caso "${opciones.caso}"`);

  const llm = createLLMProvider();
  if (!llm) {
    throw new Error("No hay proveedor de IA configurado (GEMINI_API_KEY u otro en .env.local): el examen necesita la IA real.");
  }

  const turnos = casos.reduce((a, c) => a + c.turnos.length, 0) * opciones.repeticiones;
  console.log(`Examen: ${casos.length} conversación(es) × ${opciones.repeticiones} = ${turnos} turnos contra la IA real.\n`);

  const resultados: ResultadoCaso[] = [];
  for (const caso of casos) {
    for (let rep = 1; rep <= opciones.repeticiones; rep++) {
      const r = await correrCaso(caso, rep, config, llm);
      resultados.push(r);
      const n = r.turnos.reduce((a, t) => a + t.fallas.length, 0);
      console.log(`${r.error ? "ERROR " : n === 0 ? "ok    " : "FALLA "} ${caso.id}${opciones.repeticiones > 1 ? ` #${rep}` : ""}${n ? ` (${n})` : ""}`);
    }
  }

  const fecha = new Date().toISOString().slice(0, 16).replace("T", " ");
  const modelo = process.env.GEMINI_MODEL ?? process.env.AI_PROVIDER_ORDER ?? "según AI_PROVIDER_ORDER";
  const texto = informe(resultados, { fecha, modelo });
  const salida = opciones.salida ?? join("data", "examen", `examen-${fecha.replace(/[ :]/g, "-")}.md`);
  await mkdir(dirname(salida), { recursive: true });
  await writeFile(salida, texto, "utf8");

  const bloquea = hayBloqueantes(resultados);
  console.log(`\n${bloquea ? "NO APRUEBA" : "APRUEBA"} · informe en ${salida}`);
  process.exit(bloquea ? 1 : 0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(2);
});
