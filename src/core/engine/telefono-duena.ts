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

/**
 * T-236: ¿el número trae el código del país? Meta manda los mensajes al
 * número tal cual, sin adivinar el país: "3138306315" no es el celular de
 * nadie, y el aviso con los datos del perfil de un pedido aprobado nunca le
 * llegó a la dueña (prueba real, dic-2026). Nadie se enteró porque el envío
 * falla en el servidor, no en el portal.
 *
 * Por qué no se le agrega el código solo: no se sabe cuál es. Tienda virtual
 * cobra en bolívares y su dueña tiene un celular colombiano. Se pide que lo
 * escriba completo.
 *
 * Con código de país, un número de WhatsApp tiene entre 11 y 15 dígitos
 * (57 + 10 en Colombia, 58 + 10 en Venezuela, 1 + 10 en EE. UU.) y nunca
 * empieza en 0 (el 0 de "0412…" es el prefijo de llamadas dentro del país).
 */
export function tieneCodigoDePais(telefono: string | undefined): boolean {
  const digitos = limpiarTelefono(telefono);
  return digitos !== undefined && digitos.length >= 11 && digitos.length <= 15 && !digitos.startsWith("0");
}
