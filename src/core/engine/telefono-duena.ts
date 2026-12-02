/**
 * T-173: ¿el mensaje lo manda la dueña (su número de avisos)?
 *
 * Antes se comparaba el texto exacto. WhatsApp manda el remitente como
 * "573001112233", pero la dueña había guardado "+57 300 1112233": el aviso
 * le llegaba igual (Meta acepta el número con formato), pero al tocar
 * "Aprobar" el sistema no la reconocía y le contestaba como a una clienta
 * nueva ("¿qué servicio le gustaría llevar hoy?"). Pasó en una demo.
 */

/** Solo los dígitos, o `undefined` si no queda ninguno. */
export function limpiarTelefono(telefono: string | undefined): string | undefined {
  const digitos = (telefono ?? "").replace(/\D/g, "");
  return digitos || undefined;
}

/**
 * Mismo número aunque esté escrito distinto. Si la dueña lo guardó sin el
 * código del país ("3001112233", o "04125550101" en Venezuela, con el 0 de
 * adelante), cuentan los últimos 10 dígitos; menos de 10 no se comparan, para
 * no confundir números distintos que terminan igual.
 */
export function esLaDuena(remitente: string, numeroDuena: string | undefined): boolean {
  const a = limpiarTelefono(remitente);
  const b = limpiarTelefono(numeroDuena);
  if (!a || !b) return false;
  if (a === b) return true;
  const sinCero = b.replace(/^0/, "");
  return sinCero.length === 10 && a.length > 10 && a.endsWith(sinCero);
}
