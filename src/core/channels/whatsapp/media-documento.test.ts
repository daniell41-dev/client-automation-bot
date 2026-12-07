/**
 * T-159: el catálogo en PDF se sube a Meta UNA vez y se manda por su id.
 * Con el link, Meta podía volver a bajar 24 MB del almacenamiento en cada
 * envío (y esa transferencia se paga). Si algo falla, se manda con el link
 * como antes: nunca queda peor.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { limpiarCacheDocumentos } from "@/core/channels/whatsapp/media-documento";
import { WhatsAppChannel } from "@/core/channels/whatsapp/send";

const opts = { phoneNumberId: "111111111111111", accessToken: "TOKEN", subirDocumentos: true };
const documento = { url: "https://x.supabase.co/storage/v1/object/public/catalogos/n1/catalogo-1.pdf", nombreArchivo: "Catalogo.pdf" };
const mensaje = { to: "573001112233", text: "Aquí está el catálogo 📄", documento };

const pdf = () => ({ ok: true, blob: async () => new Blob(["%PDF-1.7"], { type: "application/pdf" }) }) as unknown as Response;
const json = (cuerpo: unknown) => ({ ok: true, json: async () => cuerpo, text: async () => JSON.stringify(cuerpo) }) as unknown as Response;
const falla = (estado = 400) => ({ ok: false, status: estado, text: async () => "error" }) as unknown as Response;
const cuerpo = (llamada: unknown[]) => JSON.parse((llamada[1] as RequestInit).body as string);

beforeEach(() => limpiarCacheDocumentos());

describe("WhatsAppChannel — documento por id de Meta (T-159)", () => {
  it("la primera vez baja el PDF, lo sube a Meta y lo manda por id; la segunda solo manda", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(pdf()) // baja el PDF del almacenamiento
      .mockResolvedValueOnce(json({ id: "MEDIA-1" })) // lo sube a Meta
      .mockResolvedValueOnce(json({})) // manda el mensaje
      .mockResolvedValueOnce(json({})); // segundo envío
    const canal = new WhatsAppChannel({ ...opts, fetchImpl });

    await canal.send(mensaje);
    expect(fetchImpl.mock.calls[0][0]).toBe(documento.url);
    expect(fetchImpl.mock.calls[1][0]).toBe("https://graph.facebook.com/v21.0/111111111111111/media");
    expect(cuerpo(fetchImpl.mock.calls[2]).document).toEqual({ id: "MEDIA-1", filename: "Catalogo.pdf", caption: mensaje.text });

    await canal.send({ ...mensaje, to: "573009998877" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(cuerpo(fetchImpl.mock.calls[3]).document.id).toBe("MEDIA-1");
  });

  it("si no se puede subir a Meta, manda con el link como antes", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(pdf()).mockResolvedValueOnce(falla(500)).mockResolvedValueOnce(json({}));
    await new WhatsAppChannel({ ...opts, fetchImpl }).send(mensaje);
    expect(cuerpo(fetchImpl.mock.calls[2]).document.link).toBe(documento.url);
  });

  it("si Meta rechaza el id (venció o se borró), olvida el id y reintenta con el link", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(pdf())
      .mockResolvedValueOnce(json({ id: "MEDIA-VIEJO" }))
      .mockResolvedValueOnce(falla(400)) // rechaza el envío por id
      .mockResolvedValueOnce(json({})); // reintento con link
    const canal = new WhatsAppChannel({ ...opts, fetchImpl });
    await canal.send(mensaje);
    expect(cuerpo(fetchImpl.mock.calls[3]).document.link).toBe(documento.url);

    // El próximo envío vuelve a subirlo (no reusa el id rechazado).
    fetchImpl.mockResolvedValueOnce(pdf()).mockResolvedValueOnce(json({ id: "MEDIA-NUEVO" })).mockResolvedValueOnce(json({}));
    await canal.send(mensaje);
    expect(cuerpo(fetchImpl.mock.calls[6]).document.id).toBe("MEDIA-NUEVO");
  });

  it("sin la opción, igual que antes: solo el link", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json({}));
    await new WhatsAppChannel({ phoneNumberId: opts.phoneNumberId, accessToken: "TOKEN", fetchImpl }).send(mensaje);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(cuerpo(fetchImpl.mock.calls[0]).document.link).toBe(documento.url);
  });

  it("vence a los 29 días (Meta guarda lo subido 30)", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-11-01T00:00:00Z"));
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(pdf())
        .mockResolvedValueOnce(json({ id: "MEDIA-1" }))
        .mockResolvedValueOnce(json({}));
      const canal = new WhatsAppChannel({ ...opts, fetchImpl });
      await canal.send(mensaje);
      vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
      fetchImpl.mockResolvedValueOnce(pdf()).mockResolvedValueOnce(json({ id: "MEDIA-2" })).mockResolvedValueOnce(json({}));
      await canal.send(mensaje);
      expect(cuerpo(fetchImpl.mock.calls[5]).document.id).toBe("MEDIA-2");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("WhatsAppChannel — foto de producto por id de Meta (T-203)", () => {
  const foto = "https://x.supabase.co/storage/v1/object/public/productos/n1/foto-1.jpg";
  const jpg = () => ({ ok: true, blob: async () => new Blob(["jpg"], { type: "image/jpeg" }) }) as unknown as Response;

  it("la sube una vez con su tipo real y la manda por id con el pie", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(jpg()).mockResolvedValueOnce(json({ id: "FOTO-1" })).mockResolvedValueOnce(json({}));
    await new WhatsAppChannel({ ...opts, fetchImpl }).send({ to: "573001112233", text: "Bermuda R0139 — $ 75.000", imagenUrl: foto });
    const subida = (fetchImpl.mock.calls[1][1] as RequestInit).body as FormData;
    expect(subida.get("type")).toBe("image/jpeg");
    expect(cuerpo(fetchImpl.mock.calls[2]).image).toEqual({ id: "FOTO-1", caption: "Bermuda R0139 — $ 75.000" });
  });
});
