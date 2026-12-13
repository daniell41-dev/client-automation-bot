import { describe, expect, it } from "vitest";
import {
  esVentanaCerradaEnEstado,
  origenDeReferral,
  parseEcosApp,
  parseEnviosFallidos,
  parseInbound,
  payloadDeTexto,
} from "@/core/channels/whatsapp/parse";

// Payload de ejemplo con la forma real de un webhook de mensajes de Meta.
const samplePayload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "WABA_ID",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: {
              display_phone_number: "573001112233",
              phone_number_id: "111111111111111",
            },
            contacts: [
              { profile: { name: "Laura Pérez" }, wa_id: "573009998877" },
            ],
            messages: [
              {
                from: "573009998877",
                id: "wamid.ABC",
                timestamp: "1750500000",
                type: "text",
                text: { body: "Hola, quiero info de limpieza facial" },
              },
            ],
          },
        },
      ],
    },
  ],
};

describe("parseInbound", () => {
  it("extrae mensaje de texto, remitente, phone_number_id y nombre", () => {
    const messages = parseInbound(samplePayload);
    expect(messages).toHaveLength(1);
    const m = messages[0];
    expect(m.phoneNumberId).toBe("111111111111111");
    expect(m.from).toBe("573009998877");
    expect(m.text).toBe("Hola, quiero info de limpieza facial");
    expect(m.contactName).toBe("Laura Pérez");
    expect(m.timestamp).toBe(new Date(1750500000 * 1000).toISOString());
    expect(m.messageId).toBe("wamid.ABC");
  });

  it("messageId queda undefined si el payload no lo trae (no descarta el mensaje)", () => {
    const sinId = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [
                  { from: "573009998877", type: "text", text: { body: "hola" } },
                ],
              },
            },
          ],
        },
      ],
    };
    const messages = parseInbound(sinId);
    expect(messages).toHaveLength(1);
    expect(messages[0].messageId).toBeUndefined();
  });

  it("ignora eventos de estado (sin messages)", () => {
    const statusPayload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                statuses: [{ status: "delivered" }],
              },
            },
          ],
        },
      ],
    };
    expect(parseInbound(statusPayload)).toEqual([]);
  });

  it("ignora tipos no soportados (sticker, ubicación, ...)", () => {
    const audioPayload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [
                  { from: "573009998877", type: "sticker", sticker: { id: "x" } },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(parseInbound(audioPayload)).toEqual([]);
  });

  it("T-46: una nota de voz llega con texto vacío y el media_id del audio", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [
                  {
                    from: "573009998877",
                    id: "wamid.VOZ",
                    timestamp: "1750500000",
                    type: "audio",
                    audio: { id: "audio-1", mime_type: "audio/ogg; codecs=opus", voice: true },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const [m] = parseInbound(payload);
    expect(m.text).toBe("");
    expect(m.messageId).toBe("wamid.VOZ");
    expect(m.audio).toEqual({ mediaId: "audio-1", mimeType: "audio/ogg; codecs=opus" });
  });

  it("tolera payloads vacíos o inválidos", () => {
    expect(parseInbound(undefined)).toEqual([]);
    expect(parseInbound({})).toEqual([]);
    expect(parseInbound({ entry: [] })).toEqual([]);
  });
});

describe("parseInbound — imágenes (T-23.1)", () => {
  it("extrae una imagen con caption: el texto pasa a ser el caption", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [
                  {
                    from: "573009998877",
                    id: "wamid.IMG1",
                    timestamp: "1750500000",
                    type: "image",
                    image: { id: "media-1", mime_type: "image/jpeg", caption: "esto tienen?" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const messages = parseInbound(payload);
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toBe("esto tienen?");
    expect(messages[0].image).toEqual({
      mediaId: "media-1",
      mimeType: "image/jpeg",
      caption: "esto tienen?",
    });
  });

  it("extrae una imagen sin caption: el texto queda vacío", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [
                  {
                    from: "573009998877",
                    type: "image",
                    image: { id: "media-2", mime_type: "image/png" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const messages = parseInbound(payload);
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toBe("");
    expect(messages[0].image).toEqual({ mediaId: "media-2", mimeType: "image/png", caption: undefined });
  });

  it("una imagen sin id de media se descarta (no hay nada que descargar)", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                messages: [{ from: "573009998877", type: "image", image: {} }],
              },
            },
          ],
        },
      ],
    };
    expect(parseInbound(payload)).toEqual([]);
  });
});

describe("parseInbound — respuestas a botones (T-31)", () => {
  function conMensaje(message: Record<string, unknown>) {
    return {
      entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, messages: [message] } }] }],
    };
  }

  it("un botón de mensaje interactivo llega como texto (su título) + botonId", () => {
    const [m] = parseInbound(
      conMensaje({
        from: "573009998888",
        id: "wamid.B1",
        timestamp: "1750500000",
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id: "aprobar:ped-1", title: "Aprobar #12" } },
      }),
    );
    expect(m).toMatchObject({ text: "Aprobar #12", botonId: "aprobar:ped-1", from: "573009998888" });
  });

  it("un botón de plantilla (respuesta rápida) trae el payload como botonId", () => {
    const [m] = parseInbound(
      conMensaje({
        from: "573009998888",
        id: "wamid.B2",
        timestamp: "1750500000",
        type: "button",
        button: { payload: "rechazar:ped-1", text: "Rechazar" },
      }),
    );
    expect(m).toMatchObject({ text: "Rechazar", botonId: "rechazar:ped-1" });
  });
});

describe("parseEnviosFallidos (T-58)", () => {
  it("devuelve los envíos que Meta reportó como fallidos, con código y detalle", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "111" },
                statuses: [
                  { id: "wamid.1", status: "delivered", recipient_id: "573001112233" },
                  {
                    id: "wamid.2",
                    status: "failed",
                    recipient_id: "573159998877",
                    errors: [{ code: 131047, title: "Re-engagement message", error_data: { details: "More than 24 hours have passed" } }],
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const fallidos = parseEnviosFallidos(payload);
    expect(fallidos).toEqual([
      { phoneNumberId: "111", destinatario: "573159998877", codigo: 131047, detalle: "More than 24 hours have passed" },
    ]);
    expect(esVentanaCerradaEnEstado(fallidos[0].codigo)).toBe(true);
    expect(parseInbound(payload)).toEqual([]);
  });
});

// T-120: Click-to-WhatsApp. Forma del `referral` según la documentación de
// integradores (no se pudo contrastar contra un webhook real todavía).
function payloadConMensaje(mensaje: Record<string, unknown>) {
  return {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "111111111111111" },
              messages: [{ from: "573009998877", id: "wamid.REF", timestamp: "1750500000", ...mensaje }],
            },
          },
        ],
      },
    ],
  };
}

describe("referral → origen (T-120)", () => {
  const referral = {
    source_url: "https://fb.me/abc",
    source_id: "120200000000001",
    source_type: "ad",
    headline: "Jeans clásicos desde $35.000",
    body: "Escríbenos y te mostramos tallas",
    media_type: "image",
    image_url: "https://scontent.example/img.jpg",
    ctwa_clid: "ARAkLkA",
  };

  it("un mensaje desde un anuncio trae el origen", () => {
    const [msg] = parseInbound(
      payloadConMensaje({ type: "text", text: { body: "Hola, ¿tienen talla 32?" }, referral }),
    );
    expect(msg.text).toBe("Hola, ¿tienen talla 32?");
    expect(msg.origen).toEqual({
      tipo: "anuncio",
      id: "120200000000001",
      titulo: "Jeans clásicos desde $35.000",
      texto: "Escríbenos y te mostramos tallas",
      url: "https://fb.me/abc",
    });
  });

  it("un mensaje sin referral no trae origen", () => {
    const [msg] = parseInbound(payloadConMensaje({ type: "text", text: { body: "Hola" } }));
    expect(msg.origen).toBeUndefined();
  });

  it("el origen viaja también si el primer mensaje es una foto o un botón", () => {
    const [foto] = parseInbound(payloadConMensaje({ type: "image", image: { id: "M1", mime_type: "image/jpeg" }, referral }));
    expect(foto.origen?.tipo).toBe("anuncio");
    const [boton] = parseInbound(
      payloadConMensaje({ type: "button", button: { payload: "info", text: "Quiero info" }, referral }),
    );
    expect(boton.origen?.tipo).toBe("anuncio");
  });

  it("una publicación se marca como tal y los campos que faltan no rompen nada", () => {
    expect(origenDeReferral({ source_type: "post", source_id: "P9" })).toEqual({ tipo: "publicacion", id: "P9" });
  });

  it("un referral raro no hace perder el mensaje", () => {
    expect(origenDeReferral({ source_type: "status" })).toBeUndefined();
    expect(origenDeReferral("basura")).toBeUndefined();
    const [msg] = parseInbound(payloadConMensaje({ type: "text", text: { body: "Hola" }, referral: 42 }));
    expect(msg.text).toBe("Hola");
    expect(msg.origen).toBeUndefined();
  });
});

describe("parseEcosApp — coexistencia (T-233)", () => {
  // Forma del webhook `smb_message_echoes` según la referencia de Meta.
  const eco = (mensaje: Record<string, unknown>) => ({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "smb_message_echoes",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "573001112233", phone_number_id: "111111111111111" },
              message_echoes: [{ from: "573001112233", id: "wamid.ECO", timestamp: "1739321024", ...mensaje }],
            },
          },
        ],
      },
    ],
  });

  it("extrae a quién le escribió la dueña, el texto y el número del negocio", () => {
    const [e] = parseEcosApp(eco({ to: "573009998877", type: "text", text: { body: "Ya te la separo" } }));
    expect(e).toEqual({
      phoneNumberId: "111111111111111",
      para: "573009998877",
      texto: "Ya te la separo",
      timestamp: new Date(1739321024 * 1000).toISOString(),
      messageId: "wamid.ECO",
    });
  });

  it("una foto queda marcada como foto, con su pie si lo trae", () => {
    const [conPie] = parseEcosApp(eco({ to: "573009998877", type: "image", image: { caption: "Esta es" } }));
    const [sinPie] = parseEcosApp(eco({ to: "573009998877", type: "image", image: {} }));
    expect(conPie.texto).toBe("[foto] Esta es");
    expect(sinPie.texto).toBe("[foto]");
  });

  it("un tipo que no conocemos igual cuenta como mensaje de la dueña", () => {
    const [e] = parseEcosApp(eco({ to: "573009998877", type: "reaction" }));
    expect(e.texto).toBe("[mensaje]");
  });

  it("un eco sin destinatario se descarta: no dice a quién pausar", () => {
    expect(parseEcosApp(eco({ type: "text", text: { body: "hola" } }))).toEqual([]);
  });

  it("los mensajes entrantes normales no son ecos, y los ecos no son mensajes entrantes", () => {
    expect(parseEcosApp(samplePayload)).toEqual([]);
    expect(parseInbound(eco({ to: "573009998877", type: "text", text: { body: "hola" } }))).toEqual([]);
  });

  it("tolera payloads vacíos o inválidos", () => {
    expect(parseEcosApp(undefined)).toEqual([]);
    expect(parseEcosApp({ entry: [{ changes: [{ value: { message_echoes: [{ to: "1" }] } }] }] })).toEqual([]);
  });
});

describe("payloadDeTexto (T-240)", () => {
  it("es lo que parseInbound lee como un mensaje de texto del cliente", () => {
    const payload = payloadDeTexto({
      phoneNumberId: "111111111111111",
      from: "573009998877",
      text: "¿Llega mañana?",
      timestamp: "2026-12-13T15:22:00.000Z",
      messageId: "relevo:l1:2026-12-13T15:22:00.000Z",
    });
    expect(parseInbound(payload)).toEqual([
      expect.objectContaining({
        phoneNumberId: "111111111111111",
        from: "573009998877",
        text: "¿Llega mañana?",
        timestamp: "2026-12-13T15:22:00.000Z",
        messageId: "relevo:l1:2026-12-13T15:22:00.000Z",
      }),
    ]);
    // No es un eco: no pausa a nadie.
    expect(parseEcosApp(payload)).toEqual([]);
  });
});
