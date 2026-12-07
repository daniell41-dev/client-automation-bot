/**
 * T-203: la foto de un producto se reduce en el navegador ANTES de subirla.
 *
 * Por qué: una foto de celular pesa 3-6 MB y WhatsApp la muestra en una
 * pantalla de 1080 px. Reducida a 1080 px de lado mayor en JPEG queda en
 * ~150 KB: 150 productos ocupan ~25 MB en el almacenamiento y cada envío baja
 * poco tráfico. El bucket (0038) no acepta más de 1 MB.
 */

/** El tamaño final: el lado mayor queda en `max` (si ya era más chica, no se agranda). */
export function medidaReducida(ancho: number, alto: number, max = 1080): { ancho: number; alto: number } {
  const lado = Math.max(ancho, alto);
  if (lado <= max) return { ancho, alto };
  const factor = max / lado;
  return { ancho: Math.round(ancho * factor), alto: Math.round(alto * factor) };
}

/** La foto reducida, en JPEG. Solo en el navegador (usa canvas). */
export async function reducirImagen(archivo: File, max = 1080, calidad = 0.8): Promise<Blob> {
  const bitmap = await createImageBitmap(archivo);
  const { ancho, alto } = medidaReducida(bitmap.width, bitmap.height, max);
  const canvas = document.createElement("canvas");
  canvas.width = ancho;
  canvas.height = alto;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("sin canvas");
  // Fondo blanco: un PNG transparente en JPEG quedaría negro.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, ancho, alto);
  ctx.drawImage(bitmap, 0, 0, ancho, alto);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no se pudo reducir"))), "image/jpeg", calidad),
  );
}
