/**
 * T-226: chequeo del inventario para un SEGUNDO monitor (UptimeRobot, Better
 * Stack). En dic-2026 la sincronización de unidades falló en cada guardado
 * durante días y nadie se enteró: solo quedaba en el registro del servidor.
 *
 * Responde 503 si:
 * - la función del inventario (`leer_stock`, migración 0040) no responde: por
 *   ejemplo, se publicó sin aplicar la migración y todo guardado del Catálogo
 *   fallaría;
 * - hubo una falla del inventario en los últimos 15 minutos (guardar unidades,
 *   leerlas para el asistente, devolverlas de un pedido rechazado).
 *
 * Va aparte de `/api/health` a propósito: ese lo usan Docker y Traefik para
 * saber si el contenedor está sano, y un 503 ahí saca la app entera de
 * circulación (webhook incluido) por algo que solo afecta las unidades.
 * No devuelve detalles internos: la ruta es pública.
 */

import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fallaRecienteInventario } from "@/core/storage/salud-inventario";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 3000;

/** `true` si `leer_stock` responde; `null` sin Supabase (modo local). */
async function funcionResponde(): Promise<boolean | null> {
  const admin = createAdminClient();
  if (!admin) return null;
  try {
    const { error } = await admin
      .rpc("leer_stock", { p_negocio_id: "00000000-0000-0000-0000-000000000000", p_claves: [] })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    return !error;
  } catch {
    return false;
  }
}

export async function GET(): Promise<NextResponse> {
  const funcion = await funcionResponde();
  const falla = fallaRecienteInventario();
  const ok = funcion !== false && !falla;
  const inventario = funcion === null ? "sin configurar" : !funcion ? "falla" : falla ? `falló hace ${falla.haceMin} min` : "ok";
  return NextResponse.json(
    { ok, inventario, hora: new Date().toISOString() },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
