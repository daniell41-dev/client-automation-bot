/**
 * T-159: el catálogo en PDF se sube a Meta UNA vez y después se manda por id.
 * T-203: lo mismo con las fotos de los productos, por la misma razón.
 *
 * Con `document.link`, Meta descarga el archivo del almacenamiento para
 * mandarlo, y nada garantiza que no lo vuelva a bajar en cada envío: con un
 * catálogo de 24 MB y "mandar al saludar", 1.000 clientes nuevos al mes eran
 * ~24 GB de transferencia (que Supabase cobra pasado el cupo). Subido una vez,
 * el servidor lo baja una vez cada 29 días y Meta lo sirve por id.
 *
 * El id se guarda en memoria del proceso, no en la base: si el servidor se
 * reinicia (un deploy), se vuelve a subir una vez, y no hace falta otra tabla
 * ni otra migración. Meta guarda lo subido 30 días; se usa 29 de margen.
 *
 * Nunca empeora el envío: si algo falla, quien llama manda con el link como
 * antes de T-159.
 */

const VIDA_MS = 29 * 24 * 60 * 60 * 1000;

interface Entrada {
  promesa: Promise<string | null>;
  expira: number;
}

// Por proceso y no por instancia: el webhook crea un WhatsAppChannel nuevo
// en cada mensaje.
const cache = new Map<string, Entrada>();

const clave = (phoneNumberId: string, url: string) => `${phoneNumberId}|${url}`;

/** Solo para las pruebas. */
export function limpiarCacheDocumentos(): void {
  cache.clear();
}

/** Meta rechazó el id (venció o lo borraron): el próximo envío lo vuelve a subir. */
export function olvidarDocumento(phoneNumberId: string, url: string): void {
  cache.delete(clave(phoneNumberId, url));
}

export interface ParametrosDocumento {
  phoneNumberId: string;
  accessToken: string;
  apiVersion?: string;
  fetchImpl: typeof fetch;
  url: string;
  nombreArchivo: string;
  /** T-203: también las fotos de los productos ("image/jpeg"); sin valor, PDF. */
  tipo?: string;
}

async function subir(p: ParametrosDocumento): Promise<string | null> {
  const archivo = await p.fetchImpl(p.url);
  if (!archivo.ok) return null;
  const blob = await archivo.blob();
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  // El tipo real del archivo (el QR puede ser PNG); si no viene, el que dijo quien llama.
  form.append("type", blob.type || p.tipo || "application/pdf");
  form.append("file", blob, p.nombreArchivo);
  const res = await p.fetchImpl(`https://graph.facebook.com/${p.apiVersion ?? "v21.0"}/${p.phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${p.accessToken}` },
    body: form,
  });
  if (!res.ok) {
    const detalle = await res.text().catch(() => "");
    console.error(`[WhatsApp] no se pudo subir el catálogo a Meta (${res.status} ${detalle}); se manda con el link`);
    return null;
  }
  const { id } = (await res.json()) as { id?: unknown };
  return typeof id === "string" && id ? id : null;
}

/**
 * El id de Meta del documento, subiéndolo si hace falta, o `null` si no se
 * pudo. Dos envíos a la vez del mismo catálogo comparten la misma subida.
 */
export async function idDeDocumento(p: ParametrosDocumento): Promise<string | null> {
  const k = clave(p.phoneNumberId, p.url);
  const ahora = Date.now();
  const existente = cache.get(k);
  if (existente && existente.expira > ahora) return existente.promesa;

  const promesa = subir(p).catch((err) => {
    console.error("[WhatsApp] falló la subida del catálogo a Meta; se manda con el link:", err);
    return null;
  });
  const entrada = { promesa, expira: ahora + VIDA_MS };
  cache.set(k, entrada);
  const id = await promesa;
  // Si falló, no se recuerda el fallo: el próximo envío lo vuelve a intentar.
  if (!id && cache.get(k) === entrada) cache.delete(k);
  return id;
}
