/**
 * T-170: la landing muestra el precio en pesos en Colombia y en dólares en
 * cualquier otro país.
 *
 * El país se saca de la zona horaria del navegador, no de la IP: el servidor
 * (VPS detrás de Traefik) no recibe ningún dato de país, y una base de IPs o
 * un servicio externo costaría plata y mandaría la IP del visitante a un
 * tercero. Colombia tiene una sola zona horaria, así que el error se limita a
 * quien tenga el reloj de su computador mal configurado.
 */

const ZONA_COLOMBIA = "America/Bogota";

/** El precio a mostrar según la zona horaria. Sin zona (el render del servidor), el de Colombia. */
export function precioParaZona(zona: string | undefined, precioColombia: string, precioExterior: string | null): string {
  if (!precioExterior || !zona || zona === ZONA_COLOMBIA) return precioColombia;
  return precioExterior;
}
