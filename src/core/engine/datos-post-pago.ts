/**
 * T-154: datos que el negocio necesita DESPUÉS de que se aprueba el pago.
 *
 * Caso real: una cuenta de streaming. Con el pago aprobado, la dueña tiene
 * que crearle el perfil al cliente, y para eso le pide el nombre del perfil
 * y un código de 4 dígitos. Antes lo hacía a mano por el chat.
 *
 * Las preguntas son las de la dueña, tal cual, y van una por una. Las lee el
 * código, no la IA: así un código que no son 4 números se vuelve a pedir en
 * vez de pasar, y la IA no puede improvisar preguntas. Al terminar, la dueña
 * recibe un aviso con todo junto.
 *
 * T-235: cada dato puede ser de algunos productos. La misma tienda vende
 * iCloud o Canva, donde no hay perfil ni código sino el correo del cliente;
 * con preguntas de todo el negocio, a quien compraba iCloud se le pedía un
 * perfil que no existe. Al aprobar se eligen las que tocan a ese pedido.
 */

import type { BusinessConfig, Lead, PreguntaPostPago } from "@/core/types";
import { segunTrato, tratoDe } from "@/core/ai/trato";

/**
 * Pasado este tiempo sin contestar, el siguiente mensaje sigue la
 * conversación normal: si no, un cliente que vuelve días después a pedir
 * otra cosa quedaría con su mensaje anotado como "nombre del perfil".
 */
const HORAS_PARA_CONTESTAR = 48;

/**
 * T-235: tope de preguntas de un pedido. La dueña pone hasta 4, pero las de
 * un producto se repiten por cada producto del pedido que las pide; un
 * carrito grande no puede volverse un interrogatorio.
 */
const MAX_PREGUNTAS_POR_PEDIDO = 8;

/**
 * T-235: las preguntas que tocan a ESTE pedido, en el orden en que se hacen.
 *
 * Primero las de todo el negocio (una vez), después las de cada producto en
 * el orden del carrito. Por qué por producto y no una vez: quien compra
 * Netflix y Disney necesita un perfil en cada uno. Por qué el nombre del
 * producto delante solo con dos o más: con uno solo el cliente ya sabe de
 * qué se le habla, y "Para Netflix:" en cada pregunta sobra.
 */
export function preguntasDelPedido(
  config: Pick<BusinessConfig, "datosPostPago" | "services">,
  serviceIds: readonly string[],
): PreguntaPostPago[] {
  const datos = config.datosPostPago ?? [];
  const base = (d: (typeof datos)[number]): PreguntaPostPago => ({
    etiqueta: d.etiqueta,
    pregunta: d.pregunta,
    ...(d.codigo4 && { codigo4: true }),
    ...(d.correo && { correo: true }),
  });
  const generales = datos.filter((d) => !d.servicios?.length).map(base);

  // Un producto repetido en el carrito (dos líneas del mismo) cuenta una vez;
  // uno que ya no está en el catálogo no tiene nombre que mostrar y se salta.
  const productos = [...new Set(serviceIds)]
    .map((id) => config.services.find((s) => s.id === id))
    .filter((s) => s !== undefined)
    .map((s) => ({ nombre: s.name, datos: datos.filter((d) => d.servicios?.includes(s.id)) }))
    .filter((p) => p.datos.length > 0);
  const conNombre = productos.length > 1;
  const deProductos = productos.flatMap((p) =>
    p.datos.map((d) => ({
      ...base(d),
      producto: p.nombre,
      ...(conNombre && { pregunta: `Para ${p.nombre}: ${d.pregunta}` }),
    })),
  );
  return [...generales, ...deProductos].slice(0, MAX_PREGUNTAS_POR_PEDIDO);
}

/**
 * Las preguntas en curso. Un lead que empezó antes de T-235 no las tiene
 * guardadas: para él siguen siendo las de la configuración, como entonces.
 */
function preguntasEnCurso(lead: Lead, config: Pick<BusinessConfig, "datosPostPago">): PreguntaPostPago[] {
  return lead.datosPostPago?.preguntas ?? config.datosPostPago ?? [];
}

/** Al aprobar: deja anotado que se esperan los datos y devuelve la primera pregunta (o nada, si al pedido no le toca ninguna). */
export function iniciarDatosPostPago(
  lead: Lead,
  config: Pick<BusinessConfig, "datosPostPago" | "services">,
  numeroPedido: number | undefined,
  ahora: Date,
): string | undefined {
  const preguntas = preguntasDelPedido(config, (lead.items ?? []).map((i) => i.serviceId));
  if (preguntas.length === 0) return undefined;
  lead.datosPostPago = {
    ...(numeroPedido !== undefined && { pedido: numeroPedido }),
    desde: ahora.toISOString(),
    respuestas: [],
    preguntas,
  };
  return preguntas[0].pregunta;
}

/** ¿El próximo mensaje del cliente es la respuesta a una de estas preguntas? */
export function esperandoDatosPostPago(lead: Lead | null, config: Pick<BusinessConfig, "datosPostPago">, ahora: Date): boolean {
  const datos = lead?.datosPostPago;
  if (!lead || !datos || datos.respuestas.length >= preguntasEnCurso(lead, config).length) return false;
  return ahora.getTime() - new Date(datos.desde).getTime() <= HORAS_PARA_CONTESTAR * 3600_000;
}

export type ResultadoDatoPostPago =
  | { tipo: "siguiente" | "invalida"; texto: string }
  | { tipo: "completo"; texto: string; aviso: string; motivo: string };

/** Anota la respuesta del cliente a la pregunta en curso. Solo se llama si `esperandoDatosPostPago`. */
export function registrarDatoPostPago(
  lead: Lead,
  config: Pick<BusinessConfig, "datosPostPago" | "name" | "personas">,
  texto: string,
): ResultadoDatoPostPago {
  const preguntas = preguntasEnCurso(lead, config);
  const datos = lead.datosPostPago!;
  const actual = preguntas[datos.respuestas.length];
  let valor = texto.trim().slice(0, 200);
  if (actual.codigo4) {
    // "el código es 4821" vale; "12345" no (no son 4 números, sino 5).
    const codigo = valor.match(/(?<!\d)\d{4}(?!\d)/)?.[0];
    if (!codigo) return { tipo: "invalida", texto: `Necesito un código de 4 números, por ejemplo 1234. ${actual.pregunta}` };
    valor = codigo;
  } else if (actual.correo) {
    // T-235: "es carla@gmail.com" vale y llega solo el correo; la dueña lo
    // copia para invitar al cliente (iCloud, Canva, YouTube) y un "gracias"
    // en su lugar le haría escribirle a mano para pedirlo de nuevo.
    const correo = valor.match(/[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[a-z]{2,}/i)?.[0];
    if (!correo) return { tipo: "invalida", texto: `Necesito un correo, por ejemplo nombre@gmail.com. ${actual.pregunta}` };
    valor = correo;
  }
  if (!valor) return { tipo: "invalida", texto: actual.pregunta };

  datos.respuestas = [...datos.respuestas, valor];
  if (datos.respuestas.length < preguntas.length) {
    return { tipo: "siguiente", texto: preguntas[datos.respuestas.length].pregunta };
  }
  const quien = lead.name ?? lead.contact;
  const aviso = [
    `📲 ${config.name}: ${datos.pedido !== undefined ? `el pedido #${datos.pedido} de ${quien}` : quien} mandó sus datos:`,
    ...preguntas.map((p, i) => `• ${p.producto ? `${p.producto} · ` : ""}${p.etiqueta}: ${datos.respuestas[i]}`),
  ].join("\n");
  // T-239: el mismo contenido en una línea, para el "Motivo" de la plantilla.
  // Si la dueña no escribió en las últimas 24 horas, Meta solo entrega la
  // plantilla y no el texto de arriba: con un motivo fijo ("ya mandó los
  // datos…") le llegaba el aviso sin el perfil ni el código, justo lo que
  // necesita para activar la cuenta, y tenía que abrir el portal a buscarlos.
  // El producto va una vez por grupo y no en cada dato, porque el parámetro
  // tiene un largo máximo y "Netflix · Perfil … Netflix · Código …" lo gasta.
  const grupos: string[] = [];
  preguntas.forEach((p, i) => {
    const dato = `${p.etiqueta}: ${datos.respuestas[i]}`;
    if (i > 0 && p.producto === preguntas[i - 1].producto) grupos[grupos.length - 1] += ` · ${dato}`;
    else grupos.push(p.producto ? `${p.producto} · ${dato}` : dato);
  });
  const motivo = `ya mandó sus datos${datos.pedido !== undefined ? ` del pedido #${datos.pedido}` : ""}: ${grupos.join(" | ")}`;
  // T-235: en primera persona, como responde la dueña ("Recibido"). "Ya le
  // pasé sus datos a Tienda virtual" sonaba a un intermediario hablando de
  // una tienda, y quien vende cuentas es una persona que sus clientes ya
  // conocen.
  const cierre = `¡Listo, recibido! 🙌 Ya tengo ${segunTrato(tratoDe(config), "sus", "tus")} datos.`;
  return { tipo: "completo", texto: cierre, aviso, motivo };
}
