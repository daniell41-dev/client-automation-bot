/**
 * T-193: la tienda inventada contra la que corre el examen.
 *
 * Imita al mayorista de jeans de la demo (bermudas baggy en tres referencias,
 * jeans de varios cortes, precio al detal y al mayor, PDF al saludar) pero
 * con datos inventados: nunca se copian aquí datos reales de la tienda ni de
 * sus clientes. Lo que importa es la FORMA del catálogo, porque las fallas de
 * la demo salieron de ella:
 * - más de 8 productos, para que "¿qué venden?" tome el camino del catálogo grande;
 * - un producto sin descripción ("Jean de prueba"), para ver si la IA inventa la tela;
 * - tallas agotadas (0) y una talla SIN cargar (la 6 del jean de prueba), que
 *   es lo que la dueña escribió en la demo y quería decir "no hay";
 * - una referencia cuyo nombre sí dice la tela (R0002, "Rígido").
 */

import type { BusinessConfig, Service } from "@/core/types";

const TALLAS = ["6", "8", "10", "12", "14", "16"];

function bermuda(referencia: string, color: string, descripcion: string, stock: Record<string, number>): Service {
  return {
    id: `bermuda-${referencia.toLowerCase()}`,
    name: `Bermuda Baggy ${color} Ref ${referencia}`,
    description: descripcion,
    price: 75000,
    preciosMayor: [45000, 43000],
    categoria: "Bermudas>Baggy",
    modo: "pedido",
    referencia,
    variantes: { nombre: "Talla", opciones: TALLAS },
    stockPorOpcion: stock,
    stock: Object.values(stock).reduce((a, b) => a + b, 0),
  };
}

function jean(id: string, referencia: string, nombre: string, categoria: string, precio: number): Service {
  return {
    id,
    name: `${nombre} Ref ${referencia}`,
    description: "",
    price: precio,
    preciosMayor: [48000, 46000],
    categoria,
    modo: "pedido",
    referencia,
    variantes: { nombre: "Talla", opciones: TALLAS },
    stock: 30,
  };
}

export const SERVICIOS: Service[] = [
  bermuda("R0133", "Azul Oscuro", "Bermuda baggy biker en índigo oscuro, 100% algodón, tiro alto.", {
    "6": 3, "8": 5, "10": 4, "12": 6, "14": 0, "16": 2,
  }),
{ ...  bermuda("R0134", "con Rotos", "Bermuda baggy con rotos frontales, tono medio, 100% algodón.", {
    "6": 2, "8": 2, "10": 3, "12": 4, "14": 1, "16": 0,
  }), foto: "https://example.com/examen/r0134.jpg" },
  // T-203: la R0139 trae su color como lo dicen las clientas ("celeste" no está en el nombre ni la descripción).
  { ...bermuda("R0139", "Azul Hielo", "Bermuda baggy en tono azul hielo (claro), lavado nevado, 100% algodón.", {
    "6": 4, "8": 6, "10": 5, "12": 3, "14": 2, "16": 1,
  }), color: "Azul hielo (azul claro, celeste)", foto: "https://example.com/examen/r0139.jpg" },
  {
    id: "jean-prueba",
    name: "Jean de prueba",
    // Sin descripción a propósito: la tela no está cargada en ningún lado.
    description: "",
    price: 10,
    preciosMayor: [8, 7],
    modo: "pedido",
    variantes: { nombre: "Talla", opciones: ["6", "8", "10"] },
    // La talla 6 NO tiene número: la dueña la dejó vacía queriendo decir "no hay".
    stockPorOpcion: { "8": 2, "10": 20 },
    stock: 22,
  },
  {
    ...jean("jean-r0002", "R0002", "Jeans Recto Dama Rigido Tiro alto 1 Pinza Cargo moderno", "Jeans>Recto", 75000),
    description: "Jean recto cargo, tela rígida, tiro alto.",
  },
  jean("jean-r0018", "R0018", "Jean Skinny Dama Strech Tiro alto", "Jeans>Skinny", 70000),
  jean("jean-r0021", "R0021", "Jean Bota Campana Dama Tiro alto", "Jeans>Bota campana", 78000),
  jean("jean-r0030", "R0030", "Jean Boyfriend Dama Rotos", "Jeans>Boyfriend", 72000),
  jean("jean-r0045", "R0045", "Jean Pierna Ancha Dama", "Jeans>Pierna ancha", 76000),
  jean("jean-r0052", "R0052", "Jean Slim Dama Clásico", "Jeans>Slim", 65000),
  jean("short-r0060", "R0060", "Short Dama Desflecado", "Shorts>Short", 55000),
  // En la tienda real el torero va con los jeans: ofrecerlo a quien pide
  // bermudas fue lo que molestó a la clienta ("no de blullines").
  jean("torero-r0118", "R0118", "Torero Rígido Índigo", "Jeans>Torero", 68000),
];

export const NEGOCIO_EXAMEN: BusinessConfig = {
  slug: "examen-jeans",
  name: "Jeans de examen",
  currency: "COP",
  services: SERVICIOS,
  catalogo: {
    etiqueta: { singular: "Producto", plural: "Productos" },
    modoPorDefecto: "pedido",
    campos: { stock: true, categoria: true, referencia: true, detalles: true },
    escalonesMayor: [6, 12],
  },
  messages: {
    welcome: "¡Hola! Gracias por escribirnos. ¿Qué estás buscando?",
    askName: "¿A nombre de quién va el pedido?",
    askDate: "¿Para cuándo lo necesitas?",
    askConfirm: "¿Confirmas tu pedido?",
    serviceInfo: "{{servicio}}: {{precio}}",
    captured: "¡Listo, {{nombre}}!",
    fallback: "No te entendí bien, ¿me lo repites?",
  },
  followUps: [],
  ai: {
    enabled: true,
    modo: "agente",
    knowledge:
      "Somos fabricantes de jeans en Cúcuta. Vendemos al detal y al por mayor desde 6 unidades. " +
      "Hacemos envíos a toda Colombia; el costo del envío se cotiza según la ciudad. " +
      "Formas de pago: contraentrega, pago anticipado, Addi y Sistecrédito.",
  },
  personas: {
    whatsapp: {
      name: "Ana",
      tone: "cálida y cercana, como una asesora de tienda de ropa",
      language: "español de Colombia",
    },
  },
  pedidos: {
    enabled: true,
    pregunta: "¿Prefieres recogerlo en la bodega o que te lo enviemos?",
    opciones: ["Recoger en la bodega", "Envío a domicilio"],
    // T-205: el cierre de la tienda real (decisión de los socios).
    mensajeCierre:
      "Bella 😊, regálame los siguientes datos para enviarte {producto}. 💙👖\n\n📌 Nombre completo 📱 Número de teléfono 🏠 Dirección de entrega\n\nY me confirmas, por favor, ¿qué forma de pago deseas?\n💵 Pago contra entrega · 💳 Pago anticipado · 🛍️ Addi · 📲 Sistecrédito\n\nQuedo atenta a tus daticos para gestionar el envío. 🥰🚚",
  },
  catalogoPdf: {
    url: "https://example.com/catalogo-examen.pdf",
    nombreArchivo: "Catalogo de examen.pdf",
    enviarAlSaludar: true,
  },
};
