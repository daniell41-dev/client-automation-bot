"use client";

import { useSyncExternalStore } from "react";
import { precioParaZona } from "@/lib/precio-por-pais";

// La zona horaria no cambia mientras la página está abierta: no hay nada a
// qué suscribirse. useSyncExternalStore (y no useEffect + estado) para que
// el servidor y el primer render del navegador coincidan sin advertencias.
const sinSuscripcion = () => () => {};
const zonaDelNavegador = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const sinZona = () => undefined;

/** T-170: el precio en pesos en Colombia y en dólares en otros países. */
export function PrecioSegunPais({ colombia, exterior }: { colombia: string; exterior: string | null }) {
  const zona = useSyncExternalStore(sinSuscripcion, zonaDelNavegador, sinZona);
  return <>{precioParaZona(zona, colombia, exterior)}</>;
}
