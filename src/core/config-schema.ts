/**
 * Validación del `BusinessConfig` que viene de la base de datos.
 *
 * El JSONB de `negocios.config` (y el `template` de los rubros) lo editan
 * humanos desde el portal/back office: antes de dárselo al motor hay que
 * validar su forma. Espejo en Zod de los tipos de `core/types.ts`.
 */

import { z } from "zod";
import type { BusinessConfig } from "@/core/types";
import { OPCIONES_PRIMERO_MIN, OPCIONES_SEGUNDO_MIN } from "@/core/engine/seguimientos-opciones";
import { OPCIONES_RELEVO_MIN } from "@/core/engine/relevo-opciones";
import { MONEDAS_EXTRA } from "@/core/moneda";

/**
 * Exportado (T-12): el editor de Catálogo del portal valida el mismo objeto
 * Zod en el cliente, antes de enviar, que el que corre en el servidor dentro
 * de `businessConfigSchema` — nunca dos definiciones que puedan desalinearse.
 */
export const serviceSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1, "El nombre es obligatorio."),
    description: z.string(),
    price: z.number().nonnegative("El precio no puede ser negativo."),
    // T-142: un precio por escalón de `catalogo.escalonesMayor`.
    // T-143: `null` = ese escalón sin precio (la dueña llenó el de 12 y no el
    // de 6): el índice tiene que seguir alineado con `escalonesMayor`.
    preciosMayor: z.array(z.number().nonnegative("El precio al mayor no puede ser negativo.").nullable()).max(5).optional(),
    // T-163: precio en otra moneda, puesto por la dueña (nunca calculado).
    preciosMoneda: z.partialRecord(z.enum(MONEDAS_EXTRA), z.number().positive("El precio tiene que ser mayor que cero.")).optional(),
    // T-21: opcional — una harina no dura nada. La regla de "cuándo SÍ es
    // obligatoria" está en el superRefine de abajo.
    durationMinutes: z.number().positive().optional(),
    keywords: z.array(z.string()).optional(),
    categoria: z.string().optional(),
    disponible: z.boolean().optional(),
    reservable: z.boolean().optional(),
    modo: z.enum(["cita", "pedido"]).optional(),
    stock: z.number().int().nonnegative("El stock no puede ser negativo.").optional(),
    // T-179: unidades por talla. La clave es la opción tal como está en el detalle.
    stockPorOpcion: z
      .record(z.string().trim().min(1).max(30), z.number().int().nonnegative("Las unidades no pueden ser negativas."))
      .optional(),
    // T-224: lo único de las unidades que se guarda en la config (cuántas viven en `inventario`).
    unidades: z.enum(["total", "porOpcion"]).optional(),
    // T-104: referencia del mayorista y opciones (tallas, colores…).
    referencia: z.string().trim().min(1).max(40, "La referencia es muy larga.").optional(),
    // T-203: el color en palabras de las clientas.
    color: z.string().trim().min(1).max(80, "El color es muy largo.").optional(),
    // T-203: solo https: WhatsApp no descarga imágenes por http.
    foto: z.string().url().max(500).startsWith("https://", "La foto tiene que ser un link https.").optional(),
    variantes: z
      .object({
        nombre: z.string().trim().min(1, "Escriba cómo se llaman las opciones (p. ej. Talla).").max(30),
        opciones: z
          .array(z.string().trim().min(1).max(30))
          .min(1, "Agregue al menos una opción.")
          .max(40, "Máximo 40 opciones por producto."),
      })
      .optional(),
    // T-123: hasta 3 detalles (Talla, Color, Estilo), cada uno con sus opciones.
    detalles: z
      .array(
        z.object({
          nombre: z.string().trim().min(1, "Elija qué detalle es (Talla, Color…).").max(30),
          opciones: z
            .array(z.string().trim().min(1).max(30))
            .min(1, "Agregue al menos una opción.")
            .max(40, "Máximo 40 opciones por detalle."),
        }),
      )
      .max(3, "Máximo 3 detalles por producto.")
      .optional(),
  })
  .superRefine((item, ctx) => {
    // T-123: el mismo detalle dos veces ("Talla" y "talla") haría que el bot
    // no sepa cuál preguntar; opciones repetidas, en cuál anotar.
    const nombres = item.detalles?.map((d) => d.nombre.trim().toLowerCase()) ?? [];
    if (new Set(nombres).size !== nombres.length) {
      ctx.addIssue({ code: "custom", path: ["detalles"], message: "Ese detalle ya está agregado." });
    }
    item.detalles?.forEach((d, i) => {
      const ops = d.opciones.map((o) => o.trim().toLowerCase());
      if (new Set(ops).size !== ops.length) {
        ctx.addIssue({ code: "custom", path: ["detalles", i, "opciones"], message: `Hay opciones repetidas en ${d.nombre}.` });
      }
    });
    // T-104: dos opciones iguales ("30" y "30 ", o "M" y "m") harían que el
    // bot no sepa en cuál anotar el pedido.
    const opciones = item.variantes?.opciones.map((o) => o.trim().toLowerCase()) ?? [];
    if (new Set(opciones).size !== opciones.length) {
      ctx.addIssue({ code: "custom", path: ["variantes", "opciones"], message: "Hay opciones repetidas." });
    }
    // Un ítem que se agenda SÍ necesita duración: `buildCalendarEvent` calcula
    // el fin del evento con ella y `validarCita` la usa para saber si entra
    // antes del cierre. Sin ella, el evento duraría cero.
    //
    // Solo se exige cuando el ítem declara por sí mismo que es una cita
    // (`modo` explícito o el `reservable` de siempre). Cuando el camino sale
    // del rubro (`catalogo.modoPorDefecto`), este schema no tiene ese dato a
    // la vista — el motor tolera la ausencia y el editor del portal es quien
    // pide el campo cuando el rubro lo muestra.
    const esCitaPorSiMismo = item.modo === "cita" || (!item.modo && item.reservable === true);
    if (esCitaPorSiMismo && item.durationMinutes === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["durationMinutes"],
        message: "Un servicio que se agenda necesita una duración.",
      });
    }
  });

/** Forma del catálogo del rubro (T-21). Ver `CatalogoConfig` en `core/types.ts`. */
const catalogoSchema = z.object({
  etiqueta: z
    .object({
      singular: z.string().min(1),
      plural: z.string().min(1),
    })
    .optional(),
  modoPorDefecto: z.enum(["cita", "pedido"]).optional(),
  campos: z
    .object({
      duracion: z.boolean().optional(),
      stock: z.boolean().optional(),
      categoria: z.boolean().optional(),
      referencia: z.boolean().optional(),
      detalles: z.boolean().optional(),
    })
    .optional(),
  // T-22.2: entero no negativo — 0 es válido (avisar recién cuando se agota).
  stockMinimo: z.number().int().nonnegative().optional(),
  // T-142: estrictamente crecientes y desde 2 unidades: "desde 1" sería el
  // detal, y dos escalones iguales dejarían un precio que nunca se cobra.
  escalonesMayor: z
    .array(z.number().int().min(2, "Un escalón al mayor empieza desde 2 unidades."))
    .max(5, "Máximo 5 escalones.")
    .refine((e) => e.every((n, i) => i === 0 || n > e[i - 1]), "Los escalones van de menor a mayor, sin repetir.")
    .optional(),
});

/** El catálogo completo: al menos un producto/servicio (igual regla que `businessConfigSchema`). */
export const servicesSchema = z
  .array(serviceSchema)
  .min(1, "Agregue al menos un producto o servicio.");

/**
 * T-146: el catálogo del negocio, que puede quedar vacío (ver
 * `core/catalogo/eliminar.ts`). Lo usan el esquema completo y el editor del
 * portal; `servicesSchema` (mínimo 1) queda para lo que se importa.
 */
export const productosSchema = z.array(serviceSchema);

const quickRuleSchema = z.object({
  keywords: z.array(z.string().min(1)).min(1),
  respuesta: z.string().min(1),
});

const aiSchema = z.object({
  enabled: z.boolean(),
  modo: z.enum(["agente", "guiado"]).optional(),
  knowledge: z.string().optional(),
  reglas: z.array(quickRuleSchema).optional(),
  botonesMenu: z.array(z.string()).optional(),
  derivarHumano: z.boolean().optional(),
  cambiosEnProductos: z.boolean().optional(),
});

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const tramoSchema = z.object({
  desde: z.string().regex(HORA_RE, "hora HH:MM"),
  hasta: z.string().regex(HORA_RE, "hora HH:MM"),
});

const diaAtencionSchema = z.object({
  /** 0 = domingo … 6 = sábado, igual que `Date.getDay()`. */
  dow: z.number().int().min(0).max(6),
  abierto: z.boolean(),
  tramos: z.array(tramoSchema),
});

const pedidosSchema = z.object({
  enabled: z.boolean(),
  pregunta: z.string().min(1),
  opciones: z.array(z.string().min(1)).min(2).max(4),
  costoDomicilio: z.number().min(0).optional(),
  // T-205: lo escribe la dueña; vacío = el cierre de siempre.
  mensajeCierre: z.string().trim().min(1).max(1500).optional(),
  soloEnHorario: z.boolean().optional(),
});

const messagesSchema = z.object({
  welcome: z.string(),
  askName: z.string(),
  askDate: z.string(),
  askConfirm: z.string(),
  serviceInfo: z.string(),
  captured: z.string(),
  fallback: z.string(),
  citaVigente: z.string().optional(),
  askCantidad: z.string().optional(),
  askConfirmPedido: z.string().optional(),
  esperandoAprobacion: z.string().optional(),
  pedidoConfirmado: z.string().optional(),
  pedidoRechazado: z.string().optional(),
  pedidoVigente: z.string().optional(),
  pedirComprobante: z.string().optional(),
});

/**
 * T-24.4/T-24.5 — sin esto (default), el flujo de aprobación de pedidos no
 * cambia. `wompi` acá es SOLO la bandera de comportamiento — las llaves
 * viven en columnas propias de `negocios` (migración 0014), nunca en este
 * JSONB (ver el comentario largo en `types.ts#PagosConfig.wompi`).
 */
const pagosSchema = z.object({
  requiereComprobante: z.boolean().optional(),
  telefonoDestino: z.string().max(40).optional(),
  datosPago: z
    .object({
      nequi: z.string().max(40).optional(),
      llaveBreB: z.string().max(80).optional(),
      titular: z.string().max(80).optional(),
    })
    .optional(),
  // T-45: tope de 6 para que el mensaje al cliente no se vuelva una lista
  // eterna; en la práctica un negocio usa 1 a 3 cuentas.
  cuentas: z
    .array(
      z.object({
        entidad: z.string().trim().min(1).max(40),
        tipo: z.enum(["ahorros", "corriente", "billetera", "llave", "pago_movil"]),
        numero: z.string().trim().min(1).max(60),
        titular: z.string().max(80).optional(),
        documento: z.string().max(30).optional(),
        // T-164: la moneda que recibe la cuenta (sin declarar = la principal).
        moneda: z.enum(MONEDAS_EXTRA).optional(),
      }),
    )
    .max(6)
    .optional(),
  qrUrl: z.string().url().max(500).optional(),
  wompi: z
    .object({
      enabled: z.boolean().optional(),
      redirectUrl: z.string().optional(),
    })
    .optional(),
});

const followUpSchema = z.object({
  threshold: z.enum(["2h", "1d", "3d"]),
  afterMinutes: z.number().positive(),
  message: z.string(),
});

/** Exportado (T-12): el editor de Configuración valida el nombre del bot con este mismo schema. */
export const personaSchema = z.object({
  name: z.string().min(1, "El nombre del asistente es obligatorio."),
  tone: z.string(),
  language: z.string(),
  trato: z.enum(["usted", "tu"]).optional(),
});

/**
 * Forma de un slug válido. Exportado porque es la definición canónica: lo que
 * `businessConfigSchema` exige acá es lo que después hace fallar (o no) a un
 * negocio o a una plantilla de rubro, así que los formularios del back office
 * validan contra ESTE regex en vez de llevar su propia copia.
 */
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const businessConfigSchema = z.object({
  slug: z.string().regex(SLUG_RE, "slug en kebab-case"),
  name: z.string().min(1),
  rubro: z.string().optional(),
  currency: z.string().min(1),
  // T-163: otras monedas que acepta (hasta 3: con la principal, las 4 posibles).
  monedasExtra: z.array(z.enum(MONEDAS_EXTRA)).max(3).optional(),
  // T-177: 1 US$ = tasaDolar en la moneda principal.
  tasaDolar: z.number().positive().optional(),
  // T-154: hasta 4 datos que se le piden al cliente después de aprobar el pago.
  datosPostPago: z
    .array(
      z.object({
        etiqueta: z.string().trim().min(1).max(40),
        pregunta: z.string().trim().min(1).max(300),
        codigo4: z.boolean().optional(),
        // T-235: correo y código son formas excluyentes de validar la respuesta.
        correo: z.boolean().optional(),
        // T-235: en qué productos se pide. Ausente = en todos. Vacío no se
        // acepta: el portal lo trataría como "todos" y le pediría el perfil
        // de Netflix a quien compró iCloud.
        servicios: z.array(z.string().min(1)).min(1).max(100).optional(),
      })
      .refine((d) => !(d.codigo4 && d.correo), { message: "un dato es código de 4 números o correo, no los dos" }),
    )
    .max(4)
    .optional(),
  locale: z.string().optional(),
  // T-146: el catálogo puede quedar vacío (la dueña eliminó todo para
  // cargarlo de nuevo). Un negocio sin productos no atiende: quien lo deja
  // vacío lo pausa (`pausarSiCatalogoVacio`). `servicesSchema` (mínimo 1)
  // sigue valiendo para lo que se IMPORTA: un archivo sin productos es un error.
  services: productosSchema,
  // T-21: tiene que estar declarado acá o Zod lo descarta EN SILENCIO al
  // parsear (el repo no usa `.strict()` ni `.passthrough()`), y el bloque se
  // perdería entre la plantilla del rubro y el config del negocio sin que
  // nadie se entere. Es la trampa que ya anotaba la sección 2.4 del plan.
  catalogo: catalogoSchema.optional(),
  messages: messagesSchema,
  followUps: z.array(followUpSchema),
  bookingUrl: z.string().optional(),
  timezone: z.string().optional(),
  direccion: z.string().optional(),
  botActivo: z.boolean().optional(),
  // T-240: solo las opciones de la pantalla (ver `relevo-opciones.ts`).
  relevoMinutos: z
    .number()
    .refine((n) => (OPCIONES_RELEVO_MIN as readonly number[]).includes(n), "Tiempo no permitido.")
    .optional(),
  // T-20: `.catch(undefined)` en vez de invalidar el config entero — un
  // horario mal formado (o en el formato viejo de texto libre, pre-T-20)
  // nunca debe tumbar al negocio al registry estático. Sin horarios
  // válidos, el bot simplemente no valida citas contra ellos (como si no
  // los tuviera cargados).
  horarios: z.array(diaAtencionSchema).optional().catch(undefined),
  ai: aiSchema.optional(),
  pedidos: pedidosSchema.optional(),
  resumenDiario: z.object({ activo: z.boolean() }).optional(),
  seguimientos: z
    .object({
      activo: z.boolean(),
      primero: z.string().max(500, "El mensaje es muy largo.").optional(),
      segundo: z.string().max(500, "El mensaje es muy largo.").optional(),
      // T-113: solo las opciones de la pantalla, todas dentro de la ventana de 24 h.
      primeroMinutos: z
        .number()
        .refine((n) => (OPCIONES_PRIMERO_MIN as readonly number[]).includes(n), "Tiempo no permitido.")
        .optional(),
      segundoMinutos: z
        .number()
        .refine((n) => (OPCIONES_SEGUNDO_MIN as readonly number[]).includes(n), "Tiempo no permitido.")
        .optional(),
      diasSinEnvio: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    })
    .optional(),
  notifyPhoneNumber: z.string().optional(),
  avisos: z
    .object({
      modo: z.enum(["cada_pedido", "resumen"]),
      cadaMinutos: z.number().int().min(1).max(240).optional(),
    })
    .optional(),
  pagos: pagosSchema.optional(),
  personas: z
    .object({
      whatsapp: personaSchema.optional(),
      instagram: personaSchema.optional(),
      mock: personaSchema.optional(),
    })
    .optional(),
  // T-121: catálogo en PDF. La URL sale del bucket público `catalogos`
  // (migración 0031); el nombre lo ve el cliente en el chat, por eso el tope.
  catalogoPdf: z
    .object({
      url: z.string().url().max(500),
      nombreArchivo: z.string().trim().min(1).max(120),
      enviarAlSaludar: z.boolean(),
    })
    .optional(),
  // T-117: el catálogo como estaba antes de la última importación, para
  // poder deshacerla. Uno solo (el último): no es un historial.
  respaldoCatalogo: z
    .object({
      fecha: z.string(),
      services: z.array(serviceSchema),
      // T-146: también se respalda antes de eliminar varios productos; sin
      // declarar = una importación (los respaldos de antes de T-146).
      motivo: z.enum(["importacion", "eliminacion"]).optional(),
      unidades: z.record(z.string().max(120), z.number().int().nonnegative()).optional(),
    })
    .optional(),
  // Almacenamiento propio del negocio (multi-tenant sin Supabase).
  storage: z
    .object({
      spreadsheetId: z.string().optional(),
      calendarId: z.string().optional(),
    })
    .optional(),
});

/**
 * Parsea un JSON desconocido a `BusinessConfig`, o `null` si es inválido
 * (se registra el motivo; el llamador decide el fallback).
 */
/**
 * T-47: el primer motivo por el que la config no valida, en palabras para la
 * dueña, o `null` si es válida. Sin esto el portal solo decía "los cambios no
 * cumplen la forma esperada" y no había forma de saber qué corregir.
 */
export function motivoConfigInvalida(json: unknown): string | null {
  const result = businessConfigSchema.safeParse(json);
  if (result.success) return null;
  const issue = result.error.issues[0];
  // Los mensajes propios (los de `superRefine`) ya están escritos para la
  // dueña; los genéricos de Zod no, así que se dice dónde está el problema.
  return issue?.code === "custom" ? issue.message : `Hay un dato inválido en ${issue?.path.join(" → ") || "la configuración"}.`;
}

export function parseBusinessConfig(json: unknown): BusinessConfig | null {
  const result = businessConfigSchema.safeParse(json);
  if (!result.success) {
    console.warn("[config-schema] BusinessConfig inválido:", result.error.message);
    return null;
  }
  return result.data as BusinessConfig;
}
