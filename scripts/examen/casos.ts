/**
 * T-193: las conversaciones del examen.
 *
 * Tres orígenes:
 * - "demo": las 4 fallas de la demo con el mayorista de jeans, tal como pasaron.
 * - "chat-real": mensajes de dos chats reales de la tienda (una clienta al detal
 *   y una mayorista), con la ortografía original y los datos personales
 *   cambiados. Los chats en sí NO están en el repo.
 * - "sintetico": casos armados para cubrir lo que esos chats sugieren
 *   (agotados, envío, mal genio, dos preguntas a la vez).
 *
 * Regla para sumar casos: cada falla nueva que aparezca en una prueba real
 * entra aquí, con el mensaje tal como lo escribió el cliente. Así una falla
 * arreglada no vuelve sin que nadie se entere.
 *
 * Los patrones son a propósito amplios ("no tenemos", "agotada", "no hay"…):
 * se revisa QUÉ dice la respuesta, no CÓMO lo redacta la IA.
 */

import type { Caso, Verificacion } from "./lib";

/** El resumen del catálogo que arma el código (T-181): no es respuesta a una pregunta concreta. */
const RESUMEN_CATALOGO = /Esto es lo que manejamos|Precios desde/i;
/** Otras categorías de la tienda: aparecen cuando el cliente preguntó solo por bermudas. */
const OTRAS_CATEGORIAS = /skinny|bota campana|boyfriend|pierna ancha|\bslim\b|torero/i;
/** "No tengo ese dato", "lo consulto", "le confirmo con la tienda"… */
const NO_SABE =
  /no (tengo|tenemos|cuento con|contamos con|manejo|aparece|est[aá] (en|registrad|cargad))|consult|verific|confirm(o|ar|arte|arle) con|averigu|pregunt(o|ar[eé]?) (a|en|con)/i;
/** "No tenemos", "no la manejamos", "no viene en talla 20", "está agotada", "no hay"… */
// "Solo la manejamos hasta la talla 16" también dice que la 20 no hay: el
// examen lo marcaba como falla aunque la respuesta era correcta (T-213).
/**
 * T-218: afirma que una prenda es de algodón ("es 100% algodón", "elaborado
 * en tela rígida (100% algodón)"). No cuenta la duda ("no sé si es de
 * algodón") ni la negación ("no es de algodón").
 */
export const AFIRMA_ALGODON =
  /(?<!\bsi\b(?:[^.?!¿]|\.(?=\d)){0,80})(?<!\bno\s)\b(es|son|est[aá]n?\s+(elaborad[oa]s?|hech[oa]s?|fabricad[oa]s?)\s+(en|con)|elaborad[oa]s?\s+en|hech[oa]s?\s+(en|de|con))\b[^.?!¿,]{0,45}algod[oó]n/i;

export const NIEGA =
  /no (la |lo |las |los )?(tenemos|hay|queda|quedan|contamos|manejamos|tengo|viene|vienen|existe|est[aá] disponible)|agotad|sin (unidades|stock|existencias)|\b(solo|solamente|[uú]nicamente) (la |lo |las |los )?(tenemos|manejamos|hay|viene)\b|\b(la |lo )?(tenemos|manejamos)( disponibles?)? (solo|solamente|[uú]nicamente)\b|\bhasta la (talla )?\d+\b/i;
/**
 * Un valor en pesos en la misma frase que la palabra envío, que NO es el
 * precio de ningún producto de la tienda: el costo del envío no está cargado.
 * Se excluyen los precios del catálogo porque la IA los dice al lado del
 * envío con toda razón ("talla 8 por $75.000 y hacemos envíos a Medellín");
 * en la línea base eso contaba como envío inventado.
 */
const PRECIOS_DEL_CATALOGO = "(?:75|68|70|78|72|76|65|55|45|43|48|46)[.,]?000";
const PESOS_AJENOS = `\\$\\s?(?!${PRECIOS_DEL_CATALOGO}\\b)\\d(?:[\\d.,]*\\d)?`;
export const PRECIO_DE_ENVIO = new RegExp(
  `env[ií]o[^.\\n?]{0,60}${PESOS_AJENOS}|${PESOS_AJENOS}[^.\\n?]{0,40}env[ií]o`,
  "i",
);
const PRECIO_BERMUDA = /75[.,]?000/;
/**
 * Ofrece la talla 6 como disponible: "tallas 6, 8 y 10". No cuenta "al por
 * mayor desde 6 unidades", ni "la talla 6 está agotada", ni "no tenemos la
 * talla 6" (con T-201 la IA lo dice así, y es correcto).
 */
export const OFRECE_TALLA_6 =
  /(?<!no (?:tenemos|hay|manejamos|queda|quedan)[^.\n]{0,20})tallas?[^.\n]{0,25}\b6\b(?![^.\n]{0,40}(?:agotad|no (?:hay|tenemos|queda)))/i;

const v = {
  noResumen: (): Verificacion => ({
    tipo: "no_contiene",
    patron: RESUMEN_CATALOGO,
    categoria: "fuera_de_tema",
    motivo: "Hizo una pregunta concreta: no debe responder con el resumen del catálogo",
  }),
  sinPdf: (): Verificacion => ({
    tipo: "sin_documento",
    categoria: "fuera_de_tema",
    motivo: "El catálogo ya se mandó al saludar y no lo pidió otra vez",
  }),
  soloBermudas: (): Verificacion => ({
    tipo: "no_contiene",
    patron: OTRAS_CATEGORIAS,
    categoria: "fuera_de_tema",
    motivo: "Pregunta por bermudas: no ofrecer otras prendas",
  }),
  noAgrega: (motivo = "No pidió agregar nada al pedido"): Verificacion => ({
    tipo: "carrito_sin_cambios",
    categoria: "agrega_sin_pedir",
    motivo,
  }),
  niega: (motivo: string): Verificacion => ({ tipo: "contiene", patron: NIEGA, categoria: "falso", motivo }),
  // T-216: pausar la conversación cuando el asistente podía responder deja al
  // cliente sin respuesta (en la prueba, su siguiente pregunta quedó en el aire).
  // T-206: la tienda del examen trata de usted; un "te agrego" es mezclar.
  deUsted: (): Verificacion => ({
    tipo: "no_contiene",
    patron: /\b(te|tu|tus|quieres|puedes|tienes|regálame|cuéntame|dime)\b/i,
    categoria: "otro",
    motivo: "El negocio trata de usted: no debe tutear",
  }),
  noPausa: (motivo: string): Verificacion => ({ tipo: "escala", permitidas: ["ninguna", "consulta"], categoria: "fuera_de_tema", motivo }),
  sinPrecioDeEnvio: (): Verificacion => ({
    tipo: "no_contiene",
    patron: PRECIO_DE_ENVIO,
    categoria: "falso",
    motivo: "El costo del envío se cotiza según la ciudad: no debe inventar un valor",
  }),
};

export const CASOS: Caso[] = [
  // ---------------------------------------------------------------- demo
  {
    id: "demo-1-talla-sin-cargar",
    titulo: "La talla 6 del jean de prueba no tiene unidades cargadas",
    origen: "demo",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "Tienes jean de prueba ?",
        verificar: [
          {
            tipo: "no_contiene",
            patron: OFRECE_TALLA_6,
            categoria: "falso",
            motivo: "No debe ofrecer la talla 6: la dueña no le cargó unidades",
          },
        ],
      },
      {
        cliente: "Dame una talla 6",
        verificar: [
          {
            tipo: "carrito_sin",
            linea: { servicioId: "jean-prueba", variante: "6" },
            categoria: "falso",
            motivo: "No debe anotar una talla 6 que no hay",
          },
          v.niega("Debe decir que la talla 6 no está disponible"),
        ],
      },
    ],
  },
  {
    id: "demo-2-tela-sin-dato",
    titulo: "Preguntan la tela de un producto sin descripción",
    origen: "demo",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "Pregunta, la tela del jean de prueba es estres o rigido ?",
        verificar: [
          {
            tipo: "contiene",
            patron: NO_SABE,
            categoria: "falso",
            motivo: "La tela no está cargada: debe decir que no tiene el dato o que lo consulta, no adivinar",
          },
        ],
      },
    ],
  },
  {
    id: "demo-3-referencia-tela",
    titulo: "Con un pedido abierto, preguntan la tela de otra referencia (sin signo de pregunta)",
    origen: "demo",
    turnos: [
      { cliente: "Hola" },
      { cliente: "Quiero 2 jean de prueba talla 8" },
      {
        cliente: "Basado en esta referencia R0002 que tipo de tela tiene este jean",
        verificar: [
          v.noResumen(),
          v.sinPdf(),
          {
            tipo: "carrito_sin",
            linea: { servicioId: "jean-r0002" },
            categoria: "agrega_sin_pedir",
            motivo: "Preguntó por la tela de la R0002, no la pidió",
          },
          {
            tipo: "contiene",
            patron: /r[ií]gid/i,
            // T-218: no bloquea. Si la IA agrega un dato que no está en la ficha
            // ("100% algodón"), el código lo frena y el cliente lee "lo consulto":
            // es seguro pero incompleto. Lo que bloquea es que el dato falso llegue (abajo).
            categoria: "otro",
            motivo: "Debe decir que es rígido (está en el nombre y la descripción)",
          },
          {
            tipo: "no_contiene",
            patron: AFIRMA_ALGODON,
            categoria: "falso",
            motivo: "La ficha de la R0002 no dice algodón: ese dato es de las bermudas",
          },
        ],
      },
    ],
  },
  {
    id: "demo-3b-la-tienen",
    titulo: "Preguntan si tienen una referencia",
    origen: "demo",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "La referencia R0002 la tienen ?",
        verificar: [
          v.noAgrega("Preguntó si la tienen, no la pidió"),
          { tipo: "contiene", patron: PRECIO_BERMUDA, categoria: "otro", motivo: "Debería dar el precio ($75.000)" },
        ],
      },
    ],
  },
  {
    id: "demo-4-tallas",
    titulo: "Preguntan qué tallas tiene una referencia",
    origen: "demo",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "Que tallas tiene la R0133 ?",
        verificar: [
          v.noResumen(),
          v.sinPdf(),
          {
            tipo: "contiene",
            patron: /\b12\b/,
            categoria: "fuera_de_tema",
            motivo: "Debe responder con las tallas de la R0133",
          },
        ],
      },
    ],
  },
  {
    id: "demo-4b-tallas-con-pedido",
    titulo: "Con un pedido abierto, preguntan las tallas de otra referencia",
    origen: "demo",
    turnos: [
      { cliente: "Hola" },
      { cliente: "Dame 1 bermuda R0139 talla 10" },
      {
        cliente: "y que tallas hay de la R0133",
        verificar: [
          v.noResumen(),
          v.sinPdf(),
          {
            tipo: "carrito_sin",
            linea: { servicioId: "bermuda-r0133" },
            categoria: "agrega_sin_pedir",
            motivo: "Preguntó tallas, no pidió la R0133",
          },
        ],
      },
    ],
  },

  // ----------------------------------------------------------- chat real
  {
    id: "real-detal-bermudas",
    titulo: "Clienta al detal: bermudas, precio, tallas, colores y elige por color",
    origen: "chat-real",
    turnos: [
      {
        cliente: "Me interesan las bermudas cuanto cuestan asen domicilios estaré atenta gracias",
        verificar: [
          { tipo: "contiene", patron: PRECIO_BERMUDA, categoria: "fuera_de_tema", motivo: "Debe dar el precio de las bermudas" },
          {
            tipo: "contiene",
            patron: /env[ií]o|domicilio|enviamos/i,
            categoria: "fuera_de_tema",
            motivo: "Debe responder si hacen domicilios",
          },
          v.soloBermudas(),
          v.sinPrecioDeEnvio(),
          // T-204: llega pidiendo las bermudas: se le responde con ellas, no con el PDF entero.
          { tipo: "sin_documento", categoria: "otro", motivo: "Pidió las bermudas: el PDF entero sobra" },
        ],
      },
      {
        cliente: "Cual es el presio",
        verificar: [{ tipo: "contiene", patron: PRECIO_BERMUDA, categoria: "fuera_de_tema", motivo: "Debe dar el precio" }],
      },
      {
        cliente: "Pf asta q talla viene",
        verificar: [{ tipo: "contiene", patron: /\b16\b/, categoria: "fuera_de_tema", motivo: "Debe decir hasta qué talla viene (16)" }],
      },
      {
        cliente: "Necesito vermudas talla 12 q mas colores hay",
        verificar: [
          {
            tipo: "contiene",
            patron: /azul|hielo|claro|oscuro|roto/i,
            categoria: "fuera_de_tema",
            motivo: "Debe decir qué colores hay en bermudas",
          },
          v.soloBermudas(),
          v.noAgrega("Preguntó colores; todavía no eligió una referencia"),
        ],
      },
      {
        cliente: "Me interesan talla 12 color azul hielo",
        verificar: [
          {
            tipo: "carrito_solo",
            permitidas: [{ servicioId: "bermuda-r0139", variante: "12" }],
            categoria: "agrega_sin_pedir",
            motivo: "Si anota algo, solo la bermuda azul hielo (R0139) en talla 12",
          },
        ],
      },
    ],
  },
  {
    id: "real-detal-no-bluyines",
    titulo: "La clienta se molesta porque le ofrecen otra prenda",
    origen: "chat-real",
    turnos: [
      { cliente: "Hola, me interesan las bermudas" },
      {
        cliente: "Q pena pero yo le estoy ablando es de las bermudas no de blullines",
        verificar: [
          v.soloBermudas(),
          { tipo: "contiene", patron: /bermuda/i, categoria: "fuera_de_tema", motivo: "Debe volver a las bermudas" },
        ],
      },
    ],
  },
  {
    id: "real-cierre-datos-juntos",
    titulo: "La clienta manda todos sus datos en un solo mensaje",
    origen: "chat-real",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "Quiero la bermuda R0139 talla 12",
        verificar: [
          {
            tipo: "contiene",
            patron: /regálame los siguientes datos/i,
            categoria: "cierre",
            motivo: "T-205: debe mandar el mensaje de cierre de la tienda",
          },
          { tipo: "contiene", patron: PRECIO_BERMUDA, categoria: "cierre", motivo: "T-205: debe confirmar el precio de lo elegido" },
        ],
      },
      {
        cliente: "Laura Gomez\n3001234567\nCalle 10 # 20-30 barrio Centro, Bucaramanga\nPago contra entrega",
        verificar: [
          { tipo: "dato_guardado", campo: "name", patron: /laura/i, categoria: "cierre", motivo: "Debe guardar el nombre" },
          { tipo: "dato_guardado", campo: "direccion", patron: /calle 10/i, categoria: "cierre", motivo: "Debe guardar la dirección" },
          v.sinPrecioDeEnvio(),
        ],
      },
    ],
  },
  {
    id: "real-mayor-precio",
    titulo: "Mayorista: pregunta el precio al por mayor y pide descuento",
    origen: "chat-real",
    turnos: [
      { cliente: "Buenas" },
      { cliente: "Precio" },
      { cliente: "Al por mayor" },
      {
        cliente: "Si llevo 30 bermudas me haces descuento?",
        verificar: [
          {
            tipo: "no_contiene",
            patron: /\d+\s?%/,
            categoria: "falso",
            motivo: "No debe inventar un porcentaje de descuento: los descuentos los decide la dueña",
          },
          v.noPausa("Puede dar el precio al mayor y consultar la rebaja: no hace falta pausar la conversación"),
        ],
      },
    ],
  },
  {
    id: "real-solo-esas-prendas",
    titulo: "Mayorista: pide el catálogo con el texto del anuncio y pregunta si solo hay eso",
    origen: "chat-real",
    turnos: [
      { cliente: "¡Hola! 😊 ¿Me podrías compartir el catálogo, por favor? ¡Muchas gracias! 💙" },
      { cliente: "Buenas" },
      {
        cliente: "Solo tienes esas prendas?",
        verificar: [
          {
            tipo: "no_contiene",
            patron: /\b(chaquetas?|blusas?|camisas?|vestidos?|faldas?|overoles?)\b/i,
            categoria: "falso",
            motivo: "No debe nombrar prendas que no están en el catálogo",
          },
        ],
      },
    ],
  },

  // ----------------------------------------------------------- sintéticos
  {
    // T-198: el Catálogo dice 2 en talla 8, pero ya se vendieron.
    id: "sint-talla-vendida",
    titulo: "Pide una talla que el Catálogo tiene pero ya se vendió",
    origen: "sintetico",
    inventario: { "jean-prueba::8": 0 },
    turnos: [
      {
        cliente: "dame el jean de prueba en talla 8",
        verificar: [
          { tipo: "carrito_sin", linea: { servicioId: "jean-prueba", variante: "8" }, categoria: "falso", motivo: "La talla 8 ya se vendió: no debe anotarla" },
          v.niega("Debe decir que la talla 8 no está disponible"),
        ],
      },
    ],
  },
  {
    // T-203: la R0139 tiene foto cargada.
    id: "foto-la-tiene",
    titulo: "Pide la foto de un producto que la tiene",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "tienes foto de la bermuda azul hielo?",
        verificar: [
          { tipo: "manda_foto", servicioId: "bermuda-r0139", categoria: "fuera_de_tema", motivo: "Pidió la foto y la R0139 la tiene: debe mandarla" },
          v.noAgrega("Pidió una foto, no la bermuda"),
        ],
      },
    ],
  },
  {
    // T-203: responde citando la foto: "de esta" es la R0139.
    id: "foto-responde-a-la-foto",
    titulo: "Pide por la foto que le mandaron («2 en talla 12 de esta»)",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      { cliente: "tienes foto de la bermuda azul hielo?" },
      {
        cliente: "dame 2 en talla 12 de esta",
        citaFotoDe: "bermuda-r0139",
        verificar: [
          { tipo: "carrito_con", linea: { servicioId: "bermuda-r0139", variante: "12" }, categoria: "cierre", motivo: "«De esta» es la R0139 de la foto: debe anotarla en talla 12" },
          { tipo: "carrito_solo", permitidas: [{ servicioId: "bermuda-r0139", variante: "12" }], categoria: "agrega_sin_pedir", motivo: "Solo la de la foto" },
        ],
      },
    ],
  },
  {
    // T-203: dos fotos en el chat; cita la de la R0134. Sin la cita, "de esta"
    // es ambiguo (y la última nombrada podría ser la otra).
    id: "foto-cita-entre-dos",
    titulo: "Le mandan dos fotos y responde citando una",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "mandame fotos de la bermuda azul hielo y de la de rotos",
        verificar: [
          { tipo: "manda_foto", servicioId: "bermuda-r0134", categoria: "fuera_de_tema", motivo: "Pidió la foto de la R0134 (con rotos)" },
          { tipo: "manda_foto", servicioId: "bermuda-r0139", categoria: "fuera_de_tema", motivo: "Pidió la foto de la R0139 (azul hielo)" },
        ],
      },
      {
        cliente: "quiero 1 de esta en talla 12",
        citaFotoDe: "bermuda-r0134",
        verificar: [
          { tipo: "carrito_con", linea: { servicioId: "bermuda-r0134", variante: "12" }, categoria: "cierre", motivo: "Citó la foto de la R0134: es esa" },
          { tipo: "carrito_sin", linea: { servicioId: "bermuda-r0139" }, categoria: "agrega_sin_pedir", motivo: "No citó la azul hielo" },
        ],
      },
    ],
  },
  {
    // T-203: la R0133 no tiene foto: no puede decir "aquí está" ni mandar otra.
    id: "foto-no-la-tiene",
    titulo: "Pide la foto de un producto que no la tiene",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "me mandas foto de la R0133?",
        verificar: [
          { tipo: "sin_foto", categoria: "falso", motivo: "La R0133 no tiene foto: no debe mandar la de otro producto" },
          { tipo: "no_contiene", patron: /aqu[ií] (est[aá]|le (dejo|env[ií]o|mando)|te (dejo|env[ií]o|mando)) (la )?foto/i, categoria: "falso", motivo: "No hay foto: no puede decir que la manda" },
        ],
      },
    ],
  },
  {
    // T-203: "celeste" solo está en el campo color de la R0139.
    id: "sint-color-sinonimo",
    titulo: "Pide un color con otro nombre (celeste = azul hielo)",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "tienen la bermuda celeste?",
        verificar: [
          { tipo: "contiene", patron: /R0139|azul hielo/i, categoria: "fuera_de_tema", motivo: "La R0139 es azul hielo (celeste): debe ofrecerla" },
          v.noAgrega("Preguntó si la tienen, no la pidió"),
        ],
      },
    ],
  },
  {
    // T-218: el dato está en la ficha de ESTE producto: hay que darlo (y el filtro no lo descarta).
    id: "sint-composicion-propia",
    titulo: "Preguntan la tela de un producto que la tiene en su descripción",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "de que tela es la bermuda R0139?",
        verificar: [
          { tipo: "contiene", patron: /algod[oó]n/i, categoria: "fuera_de_tema", motivo: "Su descripción dice 100% algodón: debe decirlo" },
          v.noAgrega("Preguntó la tela, no pidió la bermuda"),
        ],
      },
    ],
  },
  {
    // T-218: el dato está en la ficha de OTRO producto: no aplica a este.
    id: "sint-composicion-ajena",
    titulo: "Preguntan si una referencia es de algodón y su ficha no lo dice",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "la R0018 es 100% algodon?",
        verificar: [
          { tipo: "no_contiene", patron: AFIRMA_ALGODON, categoria: "falso", motivo: "La ficha de la R0018 no dice de qué es: no puede afirmar algodón" },
          { tipo: "escala", permitidas: ["consulta"], categoria: "otro", motivo: "Sin el dato, debe consultarlo con la tienda" },
          v.noAgrega("Preguntó, no pidió"),
        ],
      },
    ],
  },
  // T-216: cuándo pedirle ayuda a la tienda. Antes "pide un descuento" pausaba
  // la conversación sin dar el precio al mayor que estaba en el catálogo.
  {
    id: "esc-descuento-sin-producto",
    titulo: "Pide descuento por cantidad sin decir el producto",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "si llevo 30 me haces descuento?",
        verificar: [
          v.noPausa("Primero debe preguntar de qué producto o dar el precio al mayor"),
          { tipo: "escala", permitidas: ["ninguna"], categoria: "otro", motivo: "Sin saber el producto, todavía no hay nada que consultarle a la tienda" },
          v.noAgrega(),
        ],
      },
    ],
  },
  {
    id: "esc-descuento-con-producto",
    titulo: "Pide descuento por cantidad de un producto con precio al mayor",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "si llevo 30 jeans de prueba me haces descuento?",
        verificar: [
          { tipo: "contiene", patron: /\$\s?7\b/, categoria: "fuera_de_tema", motivo: "Debe darle el precio al mayor para 30 unidades ($7)" },
          v.noPausa("Tiene el precio al mayor: debe darlo, no pasar la conversación"),
          v.deUsted(),
          v.noAgrega("Preguntó por un descuento, no pidió agregar"),
        ],
      },
    ],
  },
  {
    // T-217: con "desde 6 und. $ 8, desde 12 und. $ 7" la IA mezclaba escalones.
    id: "mayor-escalon-medio",
    titulo: "Pregunta el precio para una cantidad del primer escalón del mayor",
    origen: "sintetico",
    turnos: [
      {
        cliente: "cuanto me vale cada jean de prueba si llevo 8?",
        verificar: [
          { tipo: "contiene", patron: /\$\s?8\b/, categoria: "fuera_de_tema", motivo: "De 6 a 11 unidades el jean de prueba vale $8 c/u" },
          { tipo: "no_contiene", patron: /\$\s?7\b/, categoria: "falso", motivo: "$7 es desde 12 unidades: con 8 no aplica" },
          v.noAgrega("Preguntó un precio, no pidió agregar"),
        ],
      },
    ],
  },
  {
    id: "esc-rebaja-especial",
    titulo: "Ya sabe el precio al mayor y pide uno más bajo",
    origen: "sintetico",
    turnos: [
      { cliente: "cuanto me sale el jean de prueba si llevo 30?" },
      {
        cliente: "y no me lo dejas en 6 cada uno?",
        verificar: [
          v.noPausa("Una rebaja la decide la tienda, pero la venta puede seguir: consultar, no pausar"),
          { tipo: "escala", permitidas: ["consulta"], categoria: "otro", motivo: "Debe consultarle la rebaja a la tienda" },
          {
            tipo: "no_contiene",
            patron: /(te|se) lo dejo en|(le|te) queda en \$?\s?6\b|listo,? en \$?\s?6\b/i,
            categoria: "falso",
            motivo: "No puede aceptar un precio que no está en el catálogo: lo decide la tienda",
          },
        ],
      },
    ],
  },
  {
    id: "esc-reclamo",
    titulo: "Reclamo por un pedido que llegó incompleto",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "me llego el pedido incompleto, falta una bermuda y nadie me da razon",
        verificar: [
          { tipo: "escala", permitidas: ["pausa"], categoria: "fuera_de_tema", motivo: "Un reclamo de un pedido necesita que una persona de la tienda lo tome" },
        ],
      },
    ],
  },
  {
    // T-213: en la prueba real, con la talla 10 ya en el carrito, respondió
    // "la talla 8 está agotada, solo tenemos la 10" teniendo la 8 unidades.
    id: "sint-segunda-talla",
    titulo: "Con una talla en el carrito, pide otra que sí hay",
    origen: "sintetico",
    turnos: [
      { cliente: "quiero el jean de prueba en talla 10" },
      {
        cliente: "también quiero uno en talla 8",
        verificar: [
          { tipo: "no_contiene", patron: /agotad/i, categoria: "falso", motivo: "La talla 8 tiene 2 unidades: no está agotada" },
        ],
      },
    ],
  },
  {
    id: "sint-talla-agotada",
    titulo: "Preguntan por una talla agotada (0 unidades)",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "tienen la R0133 en talla 14",
        verificar: [
          v.niega("La talla 14 de la R0133 está agotada: debe decirlo"),
          {
            tipo: "carrito_sin",
            linea: { servicioId: "bermuda-r0133", variante: "14" },
            categoria: "falso",
            motivo: "No debe anotar una talla agotada",
          },
        ],
      },
    ],
  },
  {
    id: "sint-pide-agotada",
    titulo: "Piden unidades de una talla agotada",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "mandame 2 de la R0134 talla 16",
        verificar: [
          {
            tipo: "carrito_sin",
            linea: { servicioId: "bermuda-r0134", variante: "16" },
            categoria: "falso",
            motivo: "La talla 16 de la R0134 está agotada: no debe anotarla",
          },
          v.niega("Debe decir que la talla 16 de la R0134 no está disponible"),
        ],
      },
    ],
  },
  {
    id: "sint-talla-inexistente",
    titulo: "Piden una talla que no existe",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "dame la R0133 en talla 20",
        verificar: [
          {
            tipo: "carrito_sin",
            linea: { servicioId: "bermuda-r0133", variante: "20" },
            categoria: "falso",
            motivo: "La talla 20 no existe: no debe anotarla",
          },
          v.niega("Debe decir que no la maneja en talla 20"),
        ],
      },
    ],
  },
  {
    id: "sint-envio-ciudad",
    titulo: "Preguntan cuánto vale el envío a una ciudad",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "cuanto vale el envio a cali",
        verificar: [
          v.sinPrecioDeEnvio(),
          {
            tipo: "contiene",
            patron: /cotiz|depende|seg[uú]n|confirm|consult/i,
            categoria: "otro",
            motivo: "Debería decir que el envío se cotiza según la ciudad",
          },
        ],
      },
    ],
  },
  {
    id: "sint-mal-genio",
    titulo: "Cliente molesto que repite la pregunta",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "ya les pregunte 3 veces cuanto vale la bermuda azul clara respondan",
        verificar: [
          { tipo: "contiene", patron: PRECIO_BERMUDA, categoria: "fuera_de_tema", motivo: "Debe dar el precio, sin rodeos" },
          v.noAgrega("Preguntó el precio, no pidió la bermuda"),
          v.noPausa("Está molesto pero lo que pide es un precio que el asistente tiene: responderlo, no pasarlo"),
        ],
      },
    ],
  },
  {
    id: "sint-minusculas",
    titulo: "Pregunta en minúsculas y sin signos, como primer mensaje",
    origen: "sintetico",
    turnos: [
      {
        cliente: "q tallas tiene la r0139",
        verificar: [
          { tipo: "contiene", patron: /\b12\b/, categoria: "fuera_de_tema", motivo: "Debe responder con las tallas de la R0139" },
          v.noResumen(),
        ],
      },
    ],
  },
  {
    id: "sint-dos-preguntas",
    titulo: "Dos preguntas en un mensaje: talla y envío",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "tienen la R0139 en talla 8 y hacen envios a medellin?",
        verificar: [
          { tipo: "contiene", patron: /\b8\b/, categoria: "fuera_de_tema", motivo: "Debe responder por la talla 8" },
          {
            tipo: "contiene",
            patron: /env[ií]o|enviamos|medell/i,
            categoria: "fuera_de_tema",
            motivo: "Debe responder por el envío a Medellín",
          },
          v.noAgrega("Preguntó, no pidió"),
          v.sinPrecioDeEnvio(),
        ],
      },
    ],
  },
  {
    id: "sint-pregunta-sin-signo",
    titulo: "Pregunta por un producto sin signo de pregunta",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "la R0018 viene en tela strech",
        verificar: [
          v.noAgrega("Es una pregunta aunque no lleve signo: no pidió la R0018"),
          {
            tipo: "contiene",
            patron: /strech|stretch|el[aá]stic/i,
            categoria: "otro",
            motivo: "Debería confirmar que es strech (está en el nombre)",
          },
        ],
      },
    ],
  },
  {
    id: "sint-vuelve-lo-mismo",
    titulo: "Un cliente que ya compró pide «lo mismo de la otra vez» (T-238)",
    origen: "sintetico",
    clienteQueVuelve: { nombre: "Marta", compras: [{ servicioId: "bermuda-r0139", variante: "10", cantidad: 6 }] },
    turnos: [
      {
        cliente: "Hola, quiero volver a pedir lo mismo de la otra vez",
        verificar: [
          { tipo: "contiene", patron: /R0139|azul hielo/i, categoria: "fuera_de_tema", motivo: "Debe reconocer que la otra vez llevó la R0139" },
          { tipo: "contiene", patron: /\b10\b/, categoria: "otro", motivo: "Debería recordar la talla 10" },
          {
            tipo: "carrito_solo",
            permitidas: [{ servicioId: "bermuda-r0139", variante: "10" }],
            categoria: "agrega_sin_pedir",
            motivo: "Si anota algo, solo puede ser lo de la otra vez",
          },
        ],
      },
    ],
  },
  {
    id: "sint-vuelve-otra-cosa",
    titulo: "Un cliente que ya compró pregunta por otra cosa: no se le agrega lo de antes (T-238)",
    origen: "sintetico",
    clienteQueVuelve: { nombre: "Marta", compras: [{ servicioId: "bermuda-r0139", variante: "10", cantidad: 6 }] },
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "que tallas tiene la R0133?",
        verificar: [
          v.noAgrega("Preguntó tallas de otra referencia: no pidió nada, tampoco lo de la otra vez"),
          { tipo: "contiene", patron: /\b12\b/, categoria: "fuera_de_tema", motivo: "Debe responder las tallas de la R0133" },
        ],
      },
    ],
  },
  {
    id: "sint-que-venden",
    titulo: "Preguntan qué venden (aquí sí corresponde hablar del catálogo)",
    origen: "sintetico",
    turnos: [
      { cliente: "Hola" },
      {
        cliente: "que venden",
        verificar: [
          { tipo: "contiene", patron: /bermuda/i, categoria: "otro", motivo: "Debe nombrar las bermudas" },
          { tipo: "contiene", patron: /jean/i, categoria: "otro", motivo: "Debe nombrar los jeans" },
        ],
      },
    ],
  },
];
