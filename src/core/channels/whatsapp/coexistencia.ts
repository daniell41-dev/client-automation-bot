/**
 * T-234: conectar el número de la app WhatsApp Business de un negocio con
 * coexistencia (la dueña sigue usando la app y el asistente responde por la
 * API en el mismo número).
 *
 * Meta solo permite esto con su flujo "Embedded Signup": la ventana de
 * Facebook que abre el back office devuelve un código de un solo uso y, por
 * `postMessage`, la cuenta de WhatsApp (WABA) que quedó conectada. Este
 * módulo hace el resto, del lado del servidor, en el orden que pide la guía
 * de Meta "Onboard WhatsApp Business app users":
 *
 *   1. canjear el código por un token del negocio (vence en minutos: va primero);
 *   2. averiguar el phone_number_id si el evento no lo trajo;
 *   3. suscribir la app a la WABA (sin esto no llega NINGÚN mensaje — es el
 *      mismo `subscribed_apps` que en docs/05 §8 había que hacer a mano);
 *   4. pedir la sincronización de contactos y después la del historial.
 *
 * NO se llama a `/register`: el número ya está registrado en la app y Meta
 * pide explícitamente saltarse ese paso en coexistencia.
 *
 * Por qué 3 es fatal y 4 no: sin suscripción el asistente queda sordo y hay
 * que repetir todo; sin sincronización solo se pierde el historial viejo (el
 * asistente no lo usa todavía). Meta da 24 horas para sincronizar y una sola
 * vez: si falla, queda anotado para pedirla a mano dentro de ese plazo.
 *
 * Sin `next/*` ni SDKs (regla 3): recibe `fetch` para poder probarlo sin red.
 */

export const VERSION_GRAPH_COEXISTENCIA = "v24.0";

export interface MetaApp {
  appId: string;
  appSecret: string;
  /** Default `VERSION_GRAPH_COEXISTENCIA`. */
  version?: string;
  fetch?: typeof fetch;
  /**
   * El token permanente con el que el asistente manda los mensajes
   * (`WHATSAPP_ACCESS_TOKEN`). Si viene, se comprueba que alcance al número
   * nuevo: el asistente usa ESE token, no el del canje.
   */
  tokenDelAsistente?: string;
}

export interface DatosEmbeddedSignup {
  codigo: string;
  wabaId: string;
  phoneNumberId?: string;
}

export interface ResultadoCoexistencia {
  phoneNumberId: string;
  numeroVisible?: string;
  /** `true` si Meta confirma que el número sigue en la app (coexistencia activa). */
  enLaApp?: boolean;
  contactosSincronizados: boolean;
  historialSincronizado: boolean;
  /** Para soporte de Meta si el historial no llega. */
  historialRequestId?: string;
  /** `false` si el token del asistente no alcanza al número: no podría responder. */
  tokenDelAsistenteOk?: boolean;
  /** Lo que salió mal sin impedir la conexión, para mostrárselo al admin. */
  avisos: string[];
}

/** Un paso de la conexión falló de una forma que impide seguir. */
export class ErrorCoexistencia extends Error {
  constructor(
    readonly paso: "canje" | "numero" | "suscripcion",
    detalle: string,
  ) {
    super(detalle);
    this.name = "ErrorCoexistencia";
  }
}

export async function conectarCoexistencia(
  datos: DatosEmbeddedSignup,
  app: MetaApp,
): Promise<ResultadoCoexistencia> {
  const f = app.fetch ?? fetch;
  const base = `https://graph.facebook.com/${app.version ?? VERSION_GRAPH_COEXISTENCIA}`;
  const avisos: string[] = [];

  // 1. Canje del código. El secreto de la app viaja solo de servidor a Meta.
  const canje = new URL(`${base}/oauth/access_token`);
  canje.searchParams.set("client_id", app.appId);
  canje.searchParams.set("client_secret", app.appSecret);
  canje.searchParams.set("code", datos.codigo);
  const rCanje = await pedir(f, canje.toString());
  const token = typeof rCanje.cuerpo.access_token === "string" ? rCanje.cuerpo.access_token : "";
  if (!rCanje.ok || !token) throw new ErrorCoexistencia("canje", errorDeMeta(rCanje.cuerpo));
  const auth = { Authorization: `Bearer ${token}` };

  // 2. El evento de Meta no siempre trae el phone_number_id: se lee de la WABA.
  let phoneNumberId = datos.phoneNumberId;
  if (!phoneNumberId) {
    const r = await pedir(f, `${base}/${datos.wabaId}/phone_numbers?fields=id,display_phone_number`, { headers: auth });
    const numeros = Array.isArray(r.cuerpo.data) ? (r.cuerpo.data as { id?: string }[]) : [];
    if (!r.ok) throw new ErrorCoexistencia("numero", errorDeMeta(r.cuerpo));
    // Con varios números no hay forma segura de saber cuál era el de la app:
    // conectar el equivocado dejaría al asistente contestando en otro número.
    if (numeros.length !== 1 || !numeros[0].id) {
      throw new ErrorCoexistencia(
        "numero",
        numeros.length === 0 ? "La cuenta de WhatsApp no tiene números." : `La cuenta de WhatsApp tiene ${numeros.length} números y no se sabe cuál es el de la app.`,
      );
    }
    phoneNumberId = numeros[0].id;
  }

  // 3. Suscripción de la app a la WABA: sin esto Meta no manda los mensajes.
  const rSus = await pedir(f, `${base}/${datos.wabaId}/subscribed_apps`, { method: "POST", headers: auth });
  if (!rSus.ok || rSus.cuerpo.success === false) throw new ErrorCoexistencia("suscripcion", errorDeMeta(rSus.cuerpo));

  // Estado del número: solo informativo (si falla, la conexión ya está hecha).
  const rEstado = await pedir(f, `${base}/${phoneNumberId}?fields=is_on_biz_app,platform_type,display_phone_number`, { headers: auth });
  const numeroVisible = typeof rEstado.cuerpo.display_phone_number === "string" ? rEstado.cuerpo.display_phone_number : undefined;
  const enLaApp = typeof rEstado.cuerpo.is_on_biz_app === "boolean" ? rEstado.cuerpo.is_on_biz_app : undefined;
  if (enLaApp === false) {
    avisos.push("Meta dice que el número no quedó en la app WhatsApp Business: la conexión fue normal, sin coexistencia.");
  }

  // 4. Sincronización: primero contactos, después historial (orden de Meta).
  const sincronizar = (tipo: "smb_app_state_sync" | "history") =>
    pedir(f, `${base}/${phoneNumberId}/smb_app_data`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", sync_type: tipo }),
    });
  const rContactos = await sincronizar("smb_app_state_sync");
  if (!rContactos.ok) avisos.push(`No se pudieron sincronizar los contactos: ${errorDeMeta(rContactos.cuerpo)}`);
  const rHistorial = await sincronizar("history");
  if (!rHistorial.ok) avisos.push(`No se pudo pedir el historial: ${errorDeMeta(rHistorial.cuerpo)}`);
  const historialRequestId = typeof rHistorial.cuerpo.request_id === "string" ? rHistorial.cuerpo.request_id : undefined;

  // El asistente manda con el token permanente, no con el del canje. Si ese
  // token no ve el número (la WABA quedó en un portafolio donde el usuario
  // del sistema no tiene acceso), todo parece conectado pero el asistente no
  // puede responder: mejor saberlo acá que con el primer cliente.
  let tokenDelAsistenteOk: boolean | undefined;
  if (app.tokenDelAsistente) {
    const r = await pedir(f, `${base}/${phoneNumberId}?fields=id`, { headers: { Authorization: `Bearer ${app.tokenDelAsistente}` } });
    tokenDelAsistenteOk = r.ok;
    if (!r.ok) {
      avisos.push(
        "El token del asistente (WHATSAPP_ACCESS_TOKEN) no tiene acceso a este número: asigne el usuario del sistema a la cuenta de WhatsApp nueva (docs/05 §10).",
      );
    }
  }

  return {
    phoneNumberId,
    numeroVisible,
    enLaApp,
    contactosSincronizados: rContactos.ok,
    historialSincronizado: rHistorial.ok,
    historialRequestId,
    tokenDelAsistenteOk,
    avisos,
  };
}

interface Respuesta {
  ok: boolean;
  cuerpo: Record<string, unknown>;
}

/** Nunca lanza por red o JSON raro: devuelve `ok: false` con lo que haya. */
async function pedir(f: typeof fetch, url: string, init?: RequestInit): Promise<Respuesta> {
  try {
    const res = await f(url, init);
    const cuerpo = (await res.json().catch(() => ({}))) as unknown;
    return { ok: res.ok, cuerpo: cuerpo && typeof cuerpo === "object" ? (cuerpo as Record<string, unknown>) : {} };
  } catch (err) {
    return { ok: false, cuerpo: { error: { message: err instanceof Error ? err.message : String(err) } } };
  }
}

function errorDeMeta(cuerpo: Record<string, unknown>): string {
  const e = cuerpo.error as { message?: string; error_user_msg?: string; code?: number } | undefined;
  const texto = e?.error_user_msg ?? e?.message ?? "Meta no dio detalle";
  return e?.code ? `${texto} (código ${e.code})` : texto;
}

/** Lo que la ventana de Embedded Signup avisa por `postMessage`. */
export type EventoEmbeddedSignup =
  | { tipo: "terminado"; wabaId: string; phoneNumberId?: string }
  | { tipo: "cancelado"; paso?: string }
  | { tipo: "error"; detalle: string };

/**
 * Lee un `postMessage` de la ventana de Meta. Devuelve `null` si no es de
 * Meta o no es de Embedded Signup — la página recibe mensajes de otras
 * cosas (extensiones, el propio Next) y un mensaje ajeno con forma parecida
 * no debe poder conectar una WABA arbitraria: por eso se mira el origen.
 */
export function leerEventoEmbeddedSignup(origen: string, data: unknown): EventoEmbeddedSignup | null {
  let host: string;
  try {
    host = new URL(origen).hostname;
  } catch {
    return null;
  }
  if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return null;

  let msg: unknown = data;
  if (typeof data === "string") {
    try {
      msg = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!msg || typeof msg !== "object") return null;
  const m = msg as { type?: unknown; event?: unknown; data?: Record<string, unknown> };
  if (m.type !== "WA_EMBEDDED_SIGNUP") return null;
  const d = m.data ?? {};

  // FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING es el de coexistencia; FINISH y
  // FINISH_ONLY_WABA se aceptan igual por si la persona terminó por el camino
  // normal: el servidor lo detecta con `is_on_biz_app` y lo avisa.
  if (typeof m.event === "string" && m.event.startsWith("FINISH")) {
    const wabaId = typeof d.waba_id === "string" ? d.waba_id : "";
    if (!wabaId) return { tipo: "error", detalle: "Meta terminó sin decir qué cuenta de WhatsApp conectó." };
    const phoneNumberId = typeof d.phone_number_id === "string" && d.phone_number_id ? d.phone_number_id : undefined;
    return { tipo: "terminado", wabaId, ...(phoneNumberId && { phoneNumberId }) };
  }
  if (m.event === "CANCEL") {
    if (typeof d.error_message === "string") return { tipo: "error", detalle: d.error_message };
    return { tipo: "cancelado", ...(typeof d.current_step === "string" && { paso: d.current_step }) };
  }
  if (m.event === "ERROR") {
    return { tipo: "error", detalle: typeof d.error_message === "string" ? d.error_message : "Error en la ventana de Meta." };
  }
  return null;
}
