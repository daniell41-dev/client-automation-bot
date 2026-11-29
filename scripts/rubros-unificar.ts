/**
 * T-145: pasa los rubros de Supabase de 6 a 4 (Belleza, Restaurante, Tienda /
 * Mayorista, Servicios). El plan sale de `rubros-unificar-plan.ts` (probado
 * sin base); este script solo lo muestra y, con `--aplicar`, lo ejecuta.
 *
 * Uso:
 *   pnpm rubros:unificar             # dry-run: muestra qué haría
 *   pnpm rubros:unificar --aplicar   # lo hace de verdad
 *
 * Después, `pnpm rubros:nuevos --aplicar` crea lo que falte (p. ej. "servicios").
 *
 * Los negocios NO pierden nada: su configuración es suya (se copió del rubro
 * al crearlos); solo cambia a qué rubro apuntan. Cada plantilla que se
 * escribe pasa por `businessConfigSchema` (regla 5 de AGENTS.md).
 */

import { loadEnvLocal } from "./load-env";
import { RUBROS_BASE, RUBROS_UNIFICADOS } from "@/businesses/rubros";
import { parseBusinessConfig } from "@/core/config-schema";
import { planUnificacion } from "./rubros-unificar-plan";

async function main() {
  loadEnvLocal();
  const aplicar = process.argv.includes("--aplicar");

  const { createAdminClient } = await import("@/lib/supabase/admin");
  const admin = createAdminClient();
  if (!admin) {
    console.error("❌ Faltan NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY en .env.local");
    process.exit(1);
  }

  const [rubros, negocios, asignaciones] = await Promise.all([
    admin.from("rubros").select("id, slug"),
    admin.from("negocios").select("id, rubro_id"),
    admin.from("asignaciones").select("id, user_id, rubro_id"),
  ]);
  for (const r of [rubros, negocios, asignaciones]) {
    if (r.error) {
      console.error(`❌ No se pudo leer la base: ${r.error.message}`);
      process.exit(1);
    }
  }

  const plan = planUnificacion(RUBROS_UNIFICADOS, rubros.data ?? [], negocios.data ?? [], asignaciones.data ?? []);
  const idDe = new Map((rubros.data ?? []).map((r) => [r.slug as string, r.id as string]));
  for (const r of plan.renombrar) idDe.set(r.aSlug, r.id);

  console.log(`\n🏷️  Unificar rubros ${aplicar ? "(ESCRIBIENDO)" : "(dry-run, no escribe nada)"}\n`);
  const vacio = Object.values(plan).every((lista) => lista.length === 0);
  if (vacio) {
    console.log("✔ Ya están unificados.");
    return;
  }
  for (const r of plan.renombrar) console.log(`→ "${r.deSlug}" pasa a ser "${r.aSlug}" (mismo id; su plantilla se reemplaza por la base nueva)`);
  console.log(`→ ${plan.moverNegocios.length} negocio(s) cambian de rubro`);
  console.log(`→ ${plan.moverAsignaciones.length} asignación(es) se mueven y ${plan.borrarAsignaciones.length} repetida(s) se borran`);
  for (const r of plan.borrarRubros) console.log(`→ Se borra el rubro "${r.slug}"`);
  if (!aplicar) {
    console.log("\nPara hacerlo: pnpm rubros:unificar --aplicar");
    return;
  }

  // El orden importa: primero renombrar (el destino tiene que existir), después
  // mover negocios y asignaciones, y recién al final borrar los rubros viejos.
  // Si un paso falla, se corta: correrlo de nuevo retoma desde donde quedó.
  const falla = (paso: string, error: { message: string } | null) => {
    if (!error) return;
    console.error(`❌ ${paso}: ${error.message}`);
    process.exit(1);
  };

  for (const r of plan.renombrar) {
    const base = RUBROS_BASE.find((b) => b.slug === r.aSlug);
    if (!base) throw new Error(`Falta el rubro base "${r.aSlug}"`);
    const template = parseBusinessConfig(JSON.parse(JSON.stringify(base.template)));
    if (!template) throw new Error(`La plantilla de "${r.aSlug}" no pasa el schema`);
    const { error } = await admin
      .from("rubros")
      .update({ slug: base.slug, nombre: base.nombre, descripcion: base.descripcion, template, updated_at: new Date().toISOString() })
      .eq("id", r.id);
    falla(`Renombrar "${r.deSlug}"`, error);
    console.log(`✔ "${r.deSlug}" ahora es "${base.nombre}"`);
  }

  for (const m of plan.moverNegocios) {
    const { error } = await admin.from("negocios").update({ rubro_id: idDe.get(m.aSlug) }).eq("id", m.negocioId);
    falla(`Mover el negocio ${m.negocioId}`, error);
  }
  if (plan.moverNegocios.length) console.log(`✔ ${plan.moverNegocios.length} negocio(s) movidos`);

  if (plan.borrarAsignaciones.length) {
    const { error } = await admin.from("asignaciones").delete().in("id", plan.borrarAsignaciones);
    falla("Borrar asignaciones repetidas", error);
  }
  for (const a of plan.moverAsignaciones) {
    const { error } = await admin.from("asignaciones").update({ rubro_id: idDe.get(a.aSlug) }).eq("id", a.asignacionId);
    falla(`Mover la asignación ${a.asignacionId}`, error);
  }
  console.log("✔ Asignaciones al día");

  for (const r of plan.borrarRubros) {
    const { error } = await admin.from("rubros").delete().eq("id", r.id);
    falla(`Borrar "${r.slug}"`, error);
    console.log(`✔ Rubro "${r.slug}" borrado`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
