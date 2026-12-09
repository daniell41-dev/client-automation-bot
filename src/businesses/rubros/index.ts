/**
 * Rubros base de Aurela (T-40): las plantillas que el back office ofrece al
 * crear un negocio, y que la dueña elegirá en su primer ingreso (T-42).
 *
 * Son SOLO datos: precios y textos de ejemplo que la dueña reemplaza en el
 * portal. Lo que sí define cada rubro es la forma — si sus ítems se agendan
 * (belleza, servicios) o se venden (restaurante, tienda), qué campos tiene
 * el catálogo y si pregunta domicilio o recoger. Todas pasan por
 * `businessConfigSchema` antes de guardarse (regla 5 de AGENTS.md); el test
 * de este archivo lo verifica.
 */

import type { BusinessConfig } from "@/core/types";

export interface RubroBase {
  slug: string;
  nombre: string;
  descripcion: string;
  template: BusinessConfig;
}

/** Lun-Sáb 9:00-19:00, domingo cerrado: el horario más común en belleza. */
const HORARIO_SALON: BusinessConfig["horarios"] = [
  { dow: 0, abierto: false, tramos: [] },
  ...[1, 2, 3, 4, 5].map((dow) => ({ dow, abierto: true, tramos: [{ desde: "09:00", hasta: "19:00" }] })),
  { dow: 6, abierto: true, tramos: [{ desde: "09:00", hasta: "17:00" }] },
];

/** Mensajes de cita: comunes a los tres rubros que agendan. */
function mensajesCita(saludo: string): BusinessConfig["messages"] {
  return {
    welcome: `¡Hola! Gracias por escribirnos ${saludo} ¿Qué servicio le interesa?`,
    askName: "¡Perfecto! ¿Cuál es su nombre? 😊",
    askDate: "Genial {{nombre}} ¿Qué día y hora le queda bien?",
    askConfirm: "¿Le confirmo su cita de {{servicio}} para {{fecha}}, {{nombre}}?",
    serviceInfo: "{{servicio}}: {{descripcion}}\nDuración: {{duracion}}.\nPrecio: {{precio}}.",
    captured: "¡Listo {{nombre}}! ✨ Su cita de {{servicio}} para {{fecha}} quedó agendada. Lo esperamos.",
    fallback: "Disculpe, no le entendí 😅 ¿Qué servicio le interesa?",
  };
}

const BASE: Pick<BusinessConfig, "currency" | "locale" | "timezone" | "followUps" | "botActivo"> = {
  currency: "COP",
  locale: "es-CO",
  timezone: "America/Bogota",
  followUps: [],
  botActivo: false,
};

/**
 * T-145: un solo rubro para estética, peluquería, barbería y spa. Antes eran
 * tres rubros con plantillas casi iguales (todas agendan); juntos, el portal
 * les habla con un solo lenguaje ("servicios", "citas", "clientes") y el
 * admin no tiene que elegir entre tres parecidos. La dueña borra los
 * servicios de ejemplo que no ofrece.
 */
const belleza: BusinessConfig = {
  ...BASE,
  slug: "belleza",
  name: "Belleza",
  rubro: "Belleza",
  catalogo: { etiqueta: { singular: "Servicio", plural: "Servicios" }, modoPorDefecto: "cita" },
  services: [
    { id: "corte-dama", name: "Corte dama", description: "Corte y secado.", price: 35000, durationMinutes: 45, keywords: ["corte", "dama", "pelo"], reservable: true },
    { id: "corte-caballero", name: "Corte caballero", description: "Corte con máquina y tijera.", price: 20000, durationMinutes: 30, keywords: ["corte", "caballero", "barba"], reservable: true },
    { id: "tinte", name: "Tinte", description: "Color completo con productos profesionales.", price: 90000, durationMinutes: 120, keywords: ["tinte", "color", "mechas"], reservable: true },
    { id: "unas", name: "Uñas", description: "Manicure y pedicure semipermanente.", price: 60000, durationMinutes: 45, keywords: ["unas", "manicure", "pedicure", "semipermanente"], reservable: true },
    { id: "limpieza-facial", name: "Limpieza facial", description: "Limpieza profunda con extracción e hidratación.", price: 120000, durationMinutes: 60, keywords: ["facial", "limpieza", "cara"], reservable: true },
    { id: "masaje-relajante", name: "Masaje relajante", description: "Masaje de cuerpo completo con aceites.", price: 80000, durationMinutes: 60, keywords: ["masaje", "relajante", "spa"], reservable: true },
  ],
  messages: mensajesCita("✂️"),
  horarios: HORARIO_SALON,
  ai: { enabled: true, knowledge: "Salón de belleza: peluquería, barbería, uñas, estética y masajes. Atendemos con cita previa." },
};

const restaurante: BusinessConfig = {
  ...BASE,
  slug: "restaurante",
  name: "Restaurante",
  rubro: "Restaurante",
  catalogo: {
    etiqueta: { singular: "Plato", plural: "Menú" },
    modoPorDefecto: "pedido",
    campos: { duracion: false, stock: true, categoria: true },
    stockMinimo: 3,
  },
  services: [
    { id: "bandeja-paisa", name: "Bandeja paisa", description: "Frijoles, arroz, carne molida, chicharrón, huevo, arepa y aguacate.", price: 28000, keywords: ["bandeja", "paisa"], categoria: "Platos fuertes" },
    { id: "limonada-coco", name: "Limonada de coco", description: "Limonada natural con coco, 16 oz.", price: 8000, keywords: ["limonada", "coco", "bebida"], categoria: "Bebidas" },
  ],
  messages: {
    welcome: "¡Hola! Bienvenido 🍽️ ¿Qué le gustaría pedir hoy?",
    askName: "¡Con gusto! ¿A nombre de quién va el pedido?",
    askDate: "¿Para qué hora lo quiere?",
    askConfirm: "¿Le confirmo el pedido, {{nombre}}?",
    serviceInfo: "{{servicio}}: {{descripcion}} — {{precio}}.",
    captured: "¡Listo {{nombre}}! Su pedido quedó registrado.",
    fallback: "Disculpe, no le entendí 😅 ¿Qué le gustaría pedir?",
  },
  pedidos: {
    enabled: true,
    pregunta: "¿Se lo enviamos a domicilio o lo recoge en el local?",
    opciones: ["Domicilio", "Recoger en el local"],
    // T-221: un restaurante cerrado no recibe pedidos ni pagos.
    soloEnHorario: true,
  },
  // El antifraude de pantallazos viene activado: es la razón por la que un
  // restaurante elige Aurela. La dueña carga su Nequi en Configuración.
  pagos: { requiereComprobante: true },
  horarios: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, abierto: true, tramos: [{ desde: "11:00", hasta: "22:00" }] })),
  ai: { enabled: true, knowledge: "Restaurante con domicilios. Pagos por Nequi o Bre-B con comprobante." },
};

/**
 * T-110: mayorista de ropa (el primer cliente real: jeans al por mayor). Vende
 * como el restaurante (pedido, domicilio o recoger, comprobante), pero sus
 * clientes piden por referencia ("la 102") y eligen talla y color: es el
 * único rubro que trae esos dos campos encendidos.
 */
const tienda: BusinessConfig = {
  ...BASE,
  slug: "tienda",
  name: "Tienda",
  rubro: "Tienda / Mayorista",
  catalogo: {
    etiqueta: { singular: "Producto", plural: "Catálogo" },
    modoPorDefecto: "pedido",
    campos: { duracion: false, stock: true, categoria: true, referencia: true, detalles: true },
    stockMinimo: 6,
  },
  services: [
    {
      id: "jean-clasico",
      name: "Jean clásico",
      description: "Denim rígido, bota recta.",
      price: 35000,
      referencia: "102",
      categoria: "Jeans",
      detalles: [
        { nombre: "Talla", opciones: ["28", "30", "32", "34"] },
        { nombre: "Color", opciones: ["Azul", "Negro"] },
      ],
    },
    {
      id: "camiseta-basica",
      name: "Camiseta básica",
      description: "Algodón, cuello redondo.",
      price: 12000,
      referencia: "201",
      categoria: "Camisetas",
      detalles: [{ nombre: "Talla", opciones: ["S", "M", "L", "XL"] }],
    },
  ],
  messages: {
    welcome: "¡Hola! Bienvenido 👖 ¿Qué referencia le interesa?",
    askName: "¡Con gusto! ¿A nombre de quién va el pedido?",
    askDate: "¿Para qué día lo necesita?",
    askConfirm: "¿Le confirmo el pedido, {{nombre}}?",
    serviceInfo: "{{servicio}}: {{descripcion}} — {{precio}}.",
    captured: "¡Listo {{nombre}}! Su pedido quedó registrado.",
    fallback: "Disculpe, no le entendí 😅 ¿Qué referencia le interesa?",
  },
  pedidos: {
    enabled: true,
    pregunta: "¿Se lo enviamos o lo recoge en la bodega?",
    opciones: ["Envío", "Recoger en la bodega"],
  },
  pagos: { requiereComprobante: true },
  horarios: [
    { dow: 0, abierto: false, tramos: [] },
    ...[1, 2, 3, 4, 5, 6].map((dow) => ({ dow, abierto: true, tramos: [{ desde: "08:00", hasta: "18:00" }] })),
  ],
  ai: { enabled: true, knowledge: "Venta de ropa al por mayor. Pagos por Nequi o Bre-B con comprobante." },
};

/**
 * T-141: negocios de servicios que no son belleza ni spa (técnicos,
 * asesorías, reparaciones a domicilio, clases). Agendan como la peluquería:
 * el cliente elige el servicio y se le da una cita. Sin rubro propio, el
 * admin tenía que partir de "Belleza" y borrarle todo.
 */
const servicios: BusinessConfig = {
  ...BASE,
  slug: "servicios",
  name: "Servicios",
  rubro: "Servicios",
  catalogo: { etiqueta: { singular: "Servicio", plural: "Servicios" }, modoPorDefecto: "cita" },
  services: [
    { id: "visita-tecnica", name: "Visita técnica", description: "Revisión y diagnóstico en el lugar.", price: 50000, durationMinutes: 60, keywords: ["visita", "tecnico", "revision", "diagnostico"], reservable: true },
    { id: "asesoria", name: "Asesoría", description: "Sesión de asesoría personalizada.", price: 60000, durationMinutes: 60, keywords: ["asesoria", "consulta", "sesion"], reservable: true },
  ],
  messages: mensajesCita("🛠️"),
  horarios: [
    { dow: 0, abierto: false, tramos: [] },
    ...[1, 2, 3, 4, 5, 6].map((dow) => ({ dow, abierto: true, tramos: [{ desde: "08:00", hasta: "18:00" }] })),
  ],
  ai: { enabled: true, knowledge: "Negocio de servicios. Atendemos con cita previa." },
};

export const RUBROS_BASE: RubroBase[] = [
  { slug: "belleza", nombre: "Belleza", descripcion: "Peluquería, barbería, uñas, estética y spa, con cita previa.", template: belleza },
  { slug: "restaurante", nombre: "Restaurante", descripcion: "Pedidos para domicilio o para recoger, con pago verificado y código de retiro.", template: restaurante },
  { slug: "tienda", nombre: "Tienda / Mayorista", descripcion: "Ventas por referencia, con tallas, colores y precios al mayor, para envío o para recoger.", template: tienda },
  { slug: "servicios", nombre: "Servicios", descripcion: "Técnicos, asesorías, reparaciones o clases, con cita previa.", template: servicios },
];

/**
 * T-145: los rubros que existían antes de unificar, y a cuál pasan. Lo usa
 * `scripts/rubros-unificar.ts` para mover los negocios y asignaciones.
 */
export const RUBROS_UNIFICADOS: Record<string, string> = {
  estetica: "belleza",
  peluqueria: "belleza",
  masajes: "belleza",
  ropa: "tienda",
};
