import { describe, expect, it, vi } from "vitest";
import {
  ErrorCoexistencia,
  conectarCoexistencia,
  leerEventoEmbeddedSignup,
} from "@/core/channels/whatsapp/coexistencia";

type Respuesta = { status?: number; body: unknown };

/** Fetch falso: responde según el primer patrón que coincida con "MÉTODO url". */
function metaFalsa(rutas: [RegExp, Respuesta][]) {
  const llamadas: { metodo: string; url: string; init?: RequestInit }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    const u = String(url);
    llamadas.push({ metodo, url: u, init });
    const ruta = rutas.find(([re]) => re.test(`${metodo} ${u}`));
    const r = ruta?.[1] ?? { status: 404, body: { error: { message: "ruta no simulada" } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  return { f: f as unknown as typeof fetch, llamadas };
}

const todoBien: [RegExp, Respuesta][] = [
  [/GET .*\/oauth\/access_token/, { body: { access_token: "TOKEN-NEGOCIO" } }],
  [/GET .*\/WABA1\/phone_numbers/, { body: { data: [{ id: "PNID1", display_phone_number: "+57 300 111 2233" }] } }],
  [/POST .*\/WABA1\/subscribed_apps/, { body: { success: true } }],
  [/GET .*\/PNID1\?fields=is_on_biz_app/, { body: { is_on_biz_app: true, platform_type: "CLOUD_API", display_phone_number: "+57 300 111 2233" } }],
  [/POST .*\/PNID1\/smb_app_data/, { body: { success: true, request_id: "REQ-1" } }],
  [/GET .*\/PNID1\?fields=id$/, { body: { id: "PNID1" } }],
];

const app = { appId: "APP", appSecret: "SECRETO" };

describe("conectarCoexistencia (T-234)", () => {
  it("canjea el código, suscribe la app y pide contactos e historial, en ese orden", async () => {
    const { f, llamadas } = metaFalsa(todoBien);
    const r = await conectarCoexistencia({ codigo: "COD", wabaId: "WABA1" }, { ...app, fetch: f });

    expect(r).toMatchObject({
      phoneNumberId: "PNID1",
      numeroVisible: "+57 300 111 2233",
      enLaApp: true,
      contactosSincronizados: true,
      historialSincronizado: true,
      historialRequestId: "REQ-1",
      avisos: [],
    });
    const pasos = llamadas.map((l) => `${l.metodo} ${new URL(l.url).pathname.split("/").slice(2).join("/")}`);
    expect(pasos).toEqual([
      "GET oauth/access_token",
      "GET WABA1/phone_numbers",
      "POST WABA1/subscribed_apps",
      "GET PNID1",
      "POST PNID1/smb_app_data",
      "POST PNID1/smb_app_data",
    ]);
    const tipos = llamadas
      .filter((l) => l.url.endsWith("/smb_app_data"))
      .map((l) => JSON.parse(String(l.init?.body)).sync_type);
    expect(tipos).toEqual(["smb_app_state_sync", "history"]);
  });

  it("nunca llama a /register: el número ya está registrado en la app", async () => {
    const { f, llamadas } = metaFalsa(todoBien);
    await conectarCoexistencia({ codigo: "COD", wabaId: "WABA1" }, { ...app, fetch: f });
    expect(llamadas.some((l) => l.url.includes("/register"))).toBe(false);
  });

  it("el secreto de la app solo va en el canje, y el token del negocio en las demás llamadas", async () => {
    const { f, llamadas } = metaFalsa(todoBien);
    await conectarCoexistencia({ codigo: "COD", wabaId: "WABA1" }, { ...app, fetch: f });
    const canje = new URL(llamadas[0].url);
    expect(canje.searchParams.get("client_secret")).toBe("SECRETO");
    expect(canje.searchParams.get("code")).toBe("COD");
    for (const l of llamadas.slice(1)) {
      expect(l.url).not.toContain("SECRETO");
      expect((l.init?.headers as Record<string, string>).Authorization).toBe("Bearer TOKEN-NEGOCIO");
    }
  });

  it("si el evento trajo el phone_number_id, no lo busca en la cuenta", async () => {
    const { f, llamadas } = metaFalsa(todoBien);
    const r = await conectarCoexistencia({ codigo: "COD", wabaId: "WABA1", phoneNumberId: "PNID1" }, { ...app, fetch: f });
    expect(r.phoneNumberId).toBe("PNID1");
    expect(llamadas.some((l) => l.url.includes("phone_numbers"))).toBe(false);
  });

  it("un código vencido o ya usado corta antes de tocar nada", async () => {
    const { f, llamadas } = metaFalsa([
      [/oauth\/access_token/, { status: 400, body: { error: { message: "This authorization code has expired.", code: 100 } } }],
    ]);
    const p = conectarCoexistencia({ codigo: "VIEJO", wabaId: "WABA1" }, { ...app, fetch: f });
    await expect(p).rejects.toBeInstanceOf(ErrorCoexistencia);
    await expect(p).rejects.toMatchObject({ paso: "canje", message: "This authorization code has expired. (código 100)" });
    expect(llamadas).toHaveLength(1);
  });

  it("con varios números en la cuenta no adivina cuál conectar", async () => {
    const { f } = metaFalsa([
      [/oauth/, { body: { access_token: "T" } }],
      [/phone_numbers/, { body: { data: [{ id: "A" }, { id: "B" }] } }],
    ]);
    await expect(conectarCoexistencia({ codigo: "C", wabaId: "WABA1" }, { ...app, fetch: f })).rejects.toMatchObject({ paso: "numero" });
  });

  it("si la suscripción falla, es un error: sin ella el asistente no recibe ningún mensaje", async () => {
    const { f } = metaFalsa([
      [/oauth/, { body: { access_token: "T" } }],
      [/subscribed_apps/, { status: 403, body: { error: { message: "Permisos insuficientes" } } }],
    ]);
    await expect(
      conectarCoexistencia({ codigo: "C", wabaId: "WABA1", phoneNumberId: "PNID1" }, { ...app, fetch: f }),
    ).rejects.toMatchObject({ paso: "suscripcion", message: "Permisos insuficientes" });
  });

  it("si falla la sincronización, la conexión queda hecha y se avisa", async () => {
    const { f } = metaFalsa([
      [/POST .*smb_app_data/, { status: 400, body: { error: { message: "Ya se sincronizó" } } }],
      ...todoBien,
    ]);
    const r = await conectarCoexistencia({ codigo: "C", wabaId: "WABA1" }, { ...app, fetch: f });
    expect(r.phoneNumberId).toBe("PNID1");
    expect(r.contactosSincronizados).toBe(false);
    expect(r.historialSincronizado).toBe(false);
    expect(r.avisos).toHaveLength(2);
  });

  it("avisa si el número no quedó en la app (se conectó sin coexistencia)", async () => {
    const { f } = metaFalsa([[/GET .*PNID1\?fields=is_on_biz_app/, { body: { is_on_biz_app: false } }], ...todoBien]);
    const r = await conectarCoexistencia({ codigo: "C", wabaId: "WABA1" }, { ...app, fetch: f });
    expect(r.enLaApp).toBe(false);
    expect(r.avisos[0]).toContain("sin coexistencia");
  });

  it("comprueba que el token del asistente alcance al número nuevo", async () => {
    const sinAcceso = metaFalsa([[/GET .*PNID1\?fields=id$/, { status: 400, body: { error: { message: "Unsupported get request" } } }], ...todoBien]);
    const r = await conectarCoexistencia({ codigo: "C", wabaId: "WABA1" }, { ...app, fetch: sinAcceso.f, tokenDelAsistente: "PERMANENTE" });
    expect(r.tokenDelAsistenteOk).toBe(false);
    expect(r.avisos.join(" ")).toContain("usuario del sistema");
    const prueba = sinAcceso.llamadas.at(-1);
    expect((prueba?.init?.headers as Record<string, string>).Authorization).toBe("Bearer PERMANENTE");

    const conAcceso = metaFalsa(todoBien);
    const ok = await conectarCoexistencia({ codigo: "C", wabaId: "WABA1" }, { ...app, fetch: conAcceso.f, tokenDelAsistente: "PERMANENTE" });
    expect(ok.tokenDelAsistenteOk).toBe(true);
  });

  it("un corte de red en un paso opcional no tumba la conexión", async () => {
    const { f: base } = metaFalsa(todoBien);
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("/smb_app_data")) throw new Error("ECONNRESET");
      return base(url, init);
    }) as typeof fetch;
    const r = await conectarCoexistencia({ codigo: "C", wabaId: "WABA1" }, { ...app, fetch: f });
    expect(r.contactosSincronizados).toBe(false);
    expect(r.avisos[0]).toContain("ECONNRESET");
  });
});

describe("leerEventoEmbeddedSignup (T-234)", () => {
  const fin = JSON.stringify({
    type: "WA_EMBEDDED_SIGNUP",
    event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
    data: { waba_id: "WABA1", business_id: "B1" },
    version: 3,
  });

  it("lee el final del flujo de coexistencia", () => {
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", fin)).toEqual({ tipo: "terminado", wabaId: "WABA1" });
    expect(leerEventoEmbeddedSignup("https://web.facebook.com", fin)).toMatchObject({ tipo: "terminado" });
  });

  it("trae el phone_number_id cuando Meta lo manda", () => {
    const conNumero = JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: { waba_id: "W", phone_number_id: "P" } });
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", conNumero)).toEqual({ tipo: "terminado", wabaId: "W", phoneNumberId: "P" });
  });

  it("ignora mensajes que no vienen de Facebook, aunque tengan la misma forma", () => {
    expect(leerEventoEmbeddedSignup("https://evil.com", fin)).toBeNull();
    expect(leerEventoEmbeddedSignup("https://facebook.com.evil.com", fin)).toBeNull();
    expect(leerEventoEmbeddedSignup("null", fin)).toBeNull();
  });

  it("ignora mensajes de Facebook que no son de Embedded Signup", () => {
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", "no es json")).toBeNull();
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", JSON.stringify({ type: "OTRA_COSA" }))).toBeNull();
  });

  it("distingue cancelar de un error", () => {
    const cancel = JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { current_step: "PHONE_NUMBER_SETUP" } });
    const errorCancel = JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { error_message: "Número no elegible" } });
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", cancel)).toEqual({ tipo: "cancelado", paso: "PHONE_NUMBER_SETUP" });
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", errorCancel)).toEqual({ tipo: "error", detalle: "Número no elegible" });
  });

  it("un final sin cuenta de WhatsApp es un error, no una conexión", () => {
    const sinWaba = JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH", data: {} });
    expect(leerEventoEmbeddedSignup("https://www.facebook.com", sinWaba)).toMatchObject({ tipo: "error" });
  });
});
