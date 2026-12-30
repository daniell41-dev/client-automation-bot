import { describe, expect, it } from "vitest";
import { enlaceInstagram, enlaceWhatsApp, ETIQUETAS_WHATSAPP, MENSAJES_WHATSAPP, type OrigenWhatsApp } from "@/lib/enlace-whatsapp";

const NUMERO = "573001234567";

describe("enlaceWhatsApp (T-80)", () => {
  it("arma el enlace de wa.me con el número y el mensaje del botón", () => {
    const url = new URL(enlaceWhatsApp("hero", NUMERO));
    expect(url.origin + url.pathname).toBe(`https://wa.me/${NUMERO}`);
    expect(url.searchParams.get("text")).toBe(MENSAJES_WHATSAPP.hero);
  });

  it("cada botón manda un mensaje distinto, para saber desde qué parte escriben", () => {
    const origenes = Object.keys(MENSAJES_WHATSAPP) as OrigenWhatsApp[];
    expect(origenes).toEqual(expect.arrayContaining(["hero", "precios", "barra-movil", "cierre", "comprobante"]));
    const textos = origenes.map((o) => new URL(enlaceWhatsApp(o, NUMERO)).searchParams.get("text"));
    expect(new Set(textos).size).toBe(origenes.length);
  });

  it("cada botón tiene su propio texto, corto y que dice qué va a pasar", () => {
    const origenes = Object.keys(MENSAJES_WHATSAPP) as OrigenWhatsApp[];
    expect(Object.keys(ETIQUETAS_WHATSAPP).sort()).toEqual([...origenes].sort());
    const etiquetas = origenes.map((o) => ETIQUETAS_WHATSAPP[o]);
    expect(new Set(etiquetas).size).toBe(origenes.length);
    // Cortos: tienen que caber en una línea en el botón de un celular de 320 px
    // (medido: 25 caracteres caben; 28 ya se parten en dos líneas).
    for (const e of etiquetas) expect(e.length, e).toBeLessThanOrEqual(25);
    // Uno solo genérico: el de la barra fija del celular, que acompaña toda la página.
    expect(etiquetas.filter((e) => e === "Escríbanos por WhatsApp")).toEqual(["Escríbanos por WhatsApp"]);
    expect(ETIQUETAS_WHATSAPP["barra-movil"]).toBe("Escríbanos por WhatsApp");
  });

  it("T-83: el botón del comprobante pregunta por la revisión de comprobantes", () => {
    const url = new URL(enlaceWhatsApp("comprobante", NUMERO));
    expect(url.searchParams.get("text")).toBe("Hola, quiero saber cómo Aurela revisa los comprobantes.");
    expect(enlaceWhatsApp("comprobante", undefined)).toBe("/");
  });

  it("codifica el mensaje: tildes y signos no rompen el enlace", () => {
    expect(enlaceWhatsApp("precios", NUMERO)).not.toMatch(/[ ¿ñáéíóú]/);
  });

  it("acepta el número con espacios, + o guiones", () => {
    expect(enlaceWhatsApp("hero", "+57 300 123-4567")).toContain(`wa.me/${NUMERO}?`);
  });

  // T-192: la demo pública se apagó (la IA se paga por consulta); sin número
  // el botón se queda en la portada en vez de llevar a una página que ya no existe.
  it("sin número, o sin el código del país, se queda en la portada", () => {
    expect(enlaceWhatsApp("hero", undefined)).toBe("/");
    expect(enlaceWhatsApp("hero", "")).toBe("/");
    expect(enlaceWhatsApp("hero", "+57")).toBe("/");
    expect(enlaceWhatsApp("cierre", "3001234567")).toBe("/"); // falta el 57
    expect(enlaceWhatsApp("cierre", "5730012345")).toBe("/"); // incompleto
    expect(enlaceWhatsApp("cierre", "04125550101")).toBe("/"); // 0 de llamada nacional
  });

  // Antes solo valía 57 + 10 dígitos: con el número de ventas de otro país,
  // todos los botones de la landing llevaban a la portada sin ningún aviso.
  it("acepta el número de ventas de otro país, con su código", () => {
    expect(enlaceWhatsApp("hero", "+58 412 555 0101")).toContain("wa.me/584125550101?");
    expect(enlaceWhatsApp("barra-movil", "+1 (305) 555-0101")).toContain("wa.me/13055550101?");
  });
});

describe("enlaceInstagram (T-80)", () => {
  it("acepta el usuario con o sin @, o la URL completa", () => {
    expect(enlaceInstagram("nexo.cucuta")).toBe("https://www.instagram.com/nexo.cucuta");
    expect(enlaceInstagram("@nexo.cucuta")).toBe("https://www.instagram.com/nexo.cucuta");
    expect(enlaceInstagram("https://instagram.com/nexo.cucuta")).toBe("https://instagram.com/nexo.cucuta");
  });

  it("sin configurar, no hay enlace (el pie no lo muestra)", () => {
    expect(enlaceInstagram(undefined)).toBeNull();
    expect(enlaceInstagram("  ")).toBeNull();
  });
});
