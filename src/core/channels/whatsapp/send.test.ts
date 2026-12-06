import { describe, expect, it, vi } from "vitest";
import {
  aplanarParametro,
  MAX_TEXTO,
  partirTexto,
  buildSendRequest,
  buildTemplateRequest,
  esVentanaCerrada,
  WhatsAppChannel,
} from "@/core/channels/whatsapp/send";

const opts = {
  phoneNumberId: "111111111111111",
  accessToken: "TOKEN",
};

const plantilla = { nombre: "aviso_pedido_aprobacion", idioma: "es" };

/** Cuerpo de error tal como lo devuelve Meta cuando la ventana de 24h expiró. */
function errorVentanaCerrada(): string {
  return JSON.stringify({
    error: {
      message: "(#131047) Re-engagement message",
      code: 131047,
      error_data: { details: "Message failed to send because more than 24 hours..." },
    },
  });
}

describe("buildSendRequest", () => {
  it("construye URL, headers y body correctos", () => {
    const { url, init } = buildSendRequest(opts, {
      to: "573009998877",
      text: "Hola 💜",
    });
    expect(url).toBe(
      "https://graph.facebook.com/v21.0/111111111111111/messages",
    );
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer TOKEN");
    expect(headers["Content-Type"]).toBe("application/json");
    const body = JSON.parse(init.body as string);
    expect(body.to).toBe("573009998877");
    expect(body.type).toBe("text");
    expect(body.text.body).toBe("Hola 💜");
  });

  it("respeta una apiVersion personalizada", () => {
    const { url } = buildSendRequest({ ...opts, apiVersion: "v22.0" }, {
      to: "x",
      text: "y",
    });
    expect(url).toContain("/v22.0/");
  });
});

describe("WhatsAppChannel.send", () => {
  it("llama a fetch con la request construida", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue({ ok: true } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl });
    await channel.send({ to: "573009998877", text: "Hola" });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(channel.channel).toBe("whatsapp");
  });

  it("lanza si la respuesta no es ok", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => "bad request",
    } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl });
    await expect(channel.send({ to: "x", text: "y" })).rejects.toThrow(/400/);
  });
});

/**
 * T-25: el aviso a la dueña lo inicia el bot, así que fuera de la ventana de
 * 24h Meta solo acepta plantillas aprobadas. El canal reintenta solo ante ese
 * error concreto — ver el comentario de `CODIGOS_VENTANA_CERRADA`.
 */
describe("esVentanaCerrada", () => {
  it("reconoce el 131047 de Meta", () => {
    expect(esVentanaCerrada(errorVentanaCerrada())).toBe(true);
  });

  it("reconoce el 470 de la API vieja", () => {
    expect(esVentanaCerrada(JSON.stringify({ error: { code: 470 } }))).toBe(true);
  });

  it("un 131026 genérico (número inválido/sin WhatsApp) NO es ventana cerrada", () => {
    expect(esVentanaCerrada(JSON.stringify({ error: { code: 131026 } }))).toBe(false);
  });

  it("un cuerpo que no es JSON no se toma como ventana cerrada", () => {
    expect(esVentanaCerrada("<html>502 Bad Gateway</html>")).toBe(false);
  });
});

describe("aplanarParametro", () => {
  it("colapsa los saltos de línea en un separador (Meta los rechaza)", () => {
    expect(aplanarParametro("Harina x2\nAceite x1\nTotal: $45.000")).toBe(
      "Harina x2 · Aceite x1 · Total: $45.000",
    );
  });

  it("colapsa espacios seguidos y recorta las puntas", () => {
    expect(aplanarParametro("  Pedido    grande  ")).toBe("Pedido grande");
  });
});

describe("buildTemplateRequest", () => {
  it("arma el body de plantilla con nombre, idioma y parámetros", () => {
    const { url, init } = buildTemplateRequest(
      { ...opts, plantilla },
      "573009998877",
      ["Estética Bella", "Laura", "Harina x2\nTotal: $45.000"],
    );
    expect(url).toBe("https://graph.facebook.com/v21.0/111111111111111/messages");
    const body = JSON.parse(init.body as string);
    expect(body.type).toBe("template");
    expect(body.to).toBe("573009998877");
    expect(body.template.name).toBe("aviso_pedido_aprobacion");
    expect(body.template.language.code).toBe("es");
    expect(body.template.components[0].parameters).toEqual([
      { type: "text", text: "Estética Bella" },
      { type: "text", text: "Laura" },
      // aplanado: la plantilla no admite saltos de línea en las variables
      { type: "text", text: "Harina x2 · Total: $45.000" },
    ]);
  });
});

describe("WhatsAppChannel.send — respaldo con plantilla (T-25)", () => {
  const mensajeConPlantilla = {
    to: "573009998877",
    text: "🔔 Pedido nuevo\nCliente: Laura",
    plantillaParams: ["Estética Bella", "Laura", "Harina x2"],
  };

  it("ventana cerrada + plantilla configurada: reintenta y entrega la plantilla", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => errorVentanaCerrada(),
      } as Response)
      .mockResolvedValueOnce({ ok: true } as Response);

    const channel = new WhatsAppChannel({ ...opts, fetchImpl, plantilla });
    await expect(channel.send(mensajeConPlantilla)).resolves.toBeUndefined();

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const segundoBody = JSON.parse(fetchImpl.mock.calls[1][1].body as string);
    expect(segundoBody.type).toBe("template");
  });

  it("ventana abierta: manda texto libre y nunca toca la plantilla", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl, plantilla });

    await channel.send(mensajeConPlantilla);

    expect(fetchImpl).toHaveBeenCalledOnce();
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
    expect(body.type).toBe("text");
  });

  it("sin plantilla configurada: el error de ventana cerrada se propaga igual que antes", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => errorVentanaCerrada(),
    } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl });

    await expect(channel.send(mensajeConPlantilla)).rejects.toThrow(/131047/);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("un error que no es de ventana no gasta una plantilla", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { code: 131026 } }),
    } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl, plantilla });

    await expect(channel.send(mensajeConPlantilla)).rejects.toThrow(/131026/);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("mensaje sin plantillaParams (respuesta a cliente): no reintenta", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => errorVentanaCerrada(),
    } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl, plantilla });

    await expect(channel.send({ to: "x", text: "y" })).rejects.toThrow(/131047/);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("si la plantilla también falla, el error nombra los dos intentos", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => errorVentanaCerrada(),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { code: 132001, message: "template not found" } }),
      } as Response);

    const channel = new WhatsAppChannel({ ...opts, fetchImpl, plantilla });
    await expect(channel.send(mensajeConPlantilla)).rejects.toThrow(/texto y plantilla/);
  });
});

describe("botones de respuesta (T-31)", () => {
  const botones = [
    { id: "aprobar:ped-1", titulo: "Aprobar #12" },
    { id: "rechazar:ped-1", titulo: "Rechazar #12" },
  ];

  it("con botones manda un mensaje interactivo con el id de cada botón", () => {
    const { init } = buildSendRequest(opts, { to: "573009998888", text: "Pedido #12", botones });
    const body = JSON.parse(String(init.body));
    expect(body.type).toBe("interactive");
    expect(body.interactive.body.text).toBe("Pedido #12");
    expect(body.interactive.action.buttons).toEqual([
      { type: "reply", reply: { id: "aprobar:ped-1", title: "Aprobar #12" } },
      { type: "reply", reply: { id: "rechazar:ped-1", title: "Rechazar #12" } },
    ]);
  });

  it("si el texto supera el límite de un interactivo, va como texto plano (sin perder el mensaje)", () => {
    const { init } = buildSendRequest(opts, { to: "573009998888", text: "x".repeat(1100), botones });
    expect(JSON.parse(String(init.body)).type).toBe("text");
  });

  it("la plantilla con botones lleva el id de cada botón como payload, en orden", () => {
    const { init } = buildTemplateRequest(
      { ...opts, plantilla: { ...plantilla, conBotones: true } },
      "573009998888",
      ["Tienda", "Laura", "#12 · 2x Harina"],
      botones,
    );
    const components = JSON.parse(String(init.body)).template.components;
    expect(components.slice(1)).toEqual([
      { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "aprobar:ped-1" }] },
      { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "rechazar:ped-1" }] },
    ]);
  });

  it("T-66: el tercer botón (Pedir resto) no viaja en la plantilla, que solo tiene dos", () => {
    const { init } = buildTemplateRequest(
      { ...opts, plantilla: { ...plantilla, conBotones: true } },
      "573009998888",
      ["Tienda", "Laura", "#12 · 2x Harina"],
      [...botones, { id: "resto:ped-1", titulo: "Pedir resto #12" }],
    );
    const components = JSON.parse(String(init.body)).template.components;
    expect(components.slice(1)).toHaveLength(2);
  });

  it("una plantilla sin botones cargados en Meta no los manda (Meta rechazaría el envío)", () => {
    const { init } = buildTemplateRequest({ ...opts, plantilla }, "573009998888", ["a", "b", "c"], botones);
    expect(JSON.parse(String(init.body)).template.components).toHaveLength(1);
  });
});

describe("WhatsAppChannel.send — medidor (T-43)", () => {
  const msg = {
    to: "573001112233",
    text: "hola",
    plantillaParams: ["Laura"],
  };

  function medidor() {
    const registrar = vi.fn().mockResolvedValue(undefined);
    return { registrar, opcion: { negocio: "neg-1", repo: { registrar } } };
  }

  it("cuenta un enviado cuando Meta acepta el texto", async () => {
    const m = medidor();
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, medidor: m.opcion }).send(msg);
    expect(m.registrar).toHaveBeenCalledExactlyOnceWith({ negocio: "neg-1", enviados: 1 });
  });

  it("con la ventana cerrada cuenta la plantilla, no el texto rechazado", async () => {
    const m = medidor();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => errorVentanaCerrada() } as Response)
      .mockResolvedValueOnce({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, plantilla, medidor: m.opcion }).send(msg);
    expect(m.registrar).toHaveBeenCalledExactlyOnceWith({ negocio: "neg-1", plantillas: 1 });
  });

  it("si Meta rechaza, no cuenta nada", async () => {
    const m = medidor();
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => "{}" } as Response);
    await expect(new WhatsAppChannel({ ...opts, fetchImpl, medidor: m.opcion }).send(msg)).rejects.toThrow();
    expect(m.registrar).not.toHaveBeenCalled();
  });

  it("un fallo del medidor no rompe el envío", async () => {
    const registrar = vi.fn().mockRejectedValue(new Error("sin tabla"));
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl, medidor: { negocio: "neg-1", repo: { registrar } } });
    await expect(channel.send(msg)).resolves.toBeUndefined();
  });
});

describe("buildSendRequest — imagen (T-45)", () => {
  it("con imagenUrl manda type image con el texto como pie", () => {
    const { init } = buildSendRequest(opts, {
      to: "573001112233",
      text: "Escaneá este QR",
      imagenUrl: "https://x.supabase.co/storage/v1/object/public/pagos-qr/n/qr.png",
    });
    const body = JSON.parse(init.body as string);
    expect(body.type).toBe("image");
    expect(body.image).toEqual({
      link: "https://x.supabase.co/storage/v1/object/public/pagos-qr/n/qr.png",
      caption: "Escaneá este QR",
    });
  });
});

describe("WhatsAppChannel.send — forzarPlantilla (T-59)", () => {
  const aviso = { to: "573159998877", text: "🔔 Pedido nuevo", plantillaParams: ["Sabores", "Valero", "#1 · Total $400"] };

  it("con la ventana cerrada manda la plantilla directo, sin probar el texto", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, plantilla, forzarPlantilla: true }).send(aviso);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).type).toBe("template");
  });

  it("un mensaje sin parámetros de plantilla sale como texto aunque esté forzada", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, plantilla, forzarPlantilla: true }).send({ to: "57300", text: "hola" });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).type).toBe("text");
  });

  it("sin plantilla configurada, forzar no cambia nada (sale texto)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, forzarPlantilla: true }).send(aviso);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).type).toBe("text");
  });
});

describe("WhatsAppChannel.send — plantilla de aviso (T-212)", () => {
  const plantillaAviso = { nombre: "aviso_duena", idioma: "es" };
  const consulta = {
    to: "573159998877",
    text: "❓ Jeans: un cliente preguntó…",
    plantilla: "aviso" as const,
    plantillaParams: ["Jeans", "un cliente preguntó algo que el asistente no sabe"],
  };

  it("un aviso general usa la plantilla de aviso, no la de aprobación", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, plantilla, plantillaAviso, forzarPlantilla: true }).send(consulta);
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("aviso_duena");
  });

  it("un pedido para aprobar sigue usando la de aprobación", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    const pedido = { to: "573159998877", text: "🔔 Pedido", plantilla: "aprobacion" as const, plantillaParams: ["Jeans", "Laura", "#1"] };
    await new WhatsAppChannel({ ...opts, fetchImpl, plantilla, plantillaAviso, forzarPlantilla: true }).send(pedido);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).template.name).toBe(plantilla.nombre);
  });

  it("sin plantilla de aviso configurada, el aviso general sale como texto (no usa la de aprobación por error)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    await new WhatsAppChannel({ ...opts, fetchImpl, plantilla, forzarPlantilla: true }).send(consulta);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).type).toBe("text");
  });
});

describe("buildSendRequest — documento (T-121)", () => {
  const documento = {
    url: "https://x.supabase.co/storage/v1/object/public/catalogos/n/catalogo-1.pdf",
    nombreArchivo: "Catálogo Jeans 2026.pdf",
  };

  it("con documento manda type document con link, nombre y el texto como pie", () => {
    const { url, init } = buildSendRequest(opts, { to: "573001112233", text: "Aquí está el catálogo 📄", documento });
    expect(url).toContain("/messages");
    const body = JSON.parse(init.body as string);
    expect(body.type).toBe("document");
    expect(body.to).toBe("573001112233");
    expect(body.document).toEqual({
      link: documento.url,
      filename: "Catálogo Jeans 2026.pdf",
      caption: "Aquí está el catálogo 📄",
    });
  });

  it("sin texto no manda un pie vacío", () => {
    const body = JSON.parse(buildSendRequest(opts, { to: "573001112233", text: "", documento }).init.body as string);
    expect(body.document.caption).toBeUndefined();
  });
});

describe("T-160: textos de más de 4.096 caracteres", () => {
  it("partirTexto corta por línea y no pierde nada", () => {
    const lineas = Array.from({ length: 200 }, (_, i) => `${i + 1}. B${1000 + i} · Skinny 2 pinzas moldeador azul claro · $ 129.900`);
    const texto = lineas.join("\n");
    const partes = partirTexto(texto);
    expect(partes.length).toBeGreaterThan(1);
    for (const p of partes) expect(p.length).toBeLessThanOrEqual(MAX_TEXTO);
    expect(partes.join("\n")).toBe(texto);
  });

  it("una línea sola larguísima también se corta", () => {
    const partes = partirTexto("x".repeat(9000));
    expect(partes.map((p) => p.length)).toEqual([4096, 4096, 808]);
  });

  it("el canal manda varias partes en vez de que Meta rechace el mensaje entero", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true } as Response);
    const channel = new WhatsAppChannel({ ...opts, fetchImpl });
    const texto = Array.from({ length: 150 }, (_, i) => `Línea ${i} con bastante texto para llenar el mensaje`).join("\n");
    await channel.send({ to: "573001112233", text: texto, options: ["Sí", "No"] });
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
    for (const [, init] of fetchImpl.mock.calls) {
      const body = JSON.parse((init as RequestInit).body as string);
      const cuerpo = body.text?.body ?? body.interactive?.body?.text ?? "";
      expect(cuerpo.length).toBeLessThanOrEqual(MAX_TEXTO);
    }
  });
});
