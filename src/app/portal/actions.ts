"use server";

/**
 * Server Actions del portal de clientes.
 *
 * Todas usan el cliente del usuario (cookies): RLS garantiza que un cliente
 * solo puede tocar SUS negocios (defensa en profundidad además del chequeo
 * explícito de cada action). El negocio en sí lo crea el administrador desde
 * el back office (`crearNegocio` en `backoffice/actions.ts`) — el portal solo
 * configura lo que ya existe.
 */

import { revalidatePath } from "next/cache";
// T-157: los mismos topes que revisa el navegador antes de mandar el archivo (y que los buckets).
import {
  MAX_CATALOGO_PDF_BYTES,
  MAX_FOTO_PRODUCTO_BYTES,
  rutaFotoValida,
  MAX_QR_BYTES,
  rutaCatalogoValida,
  totalDeContentRange,
} from "@/lib/archivo-subida";
import { createUserClient, getUserRole } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorLlaveWompi, type CampoWompi } from "@/core/payments/wompi-llaves";
import { motivoConfigInvalida, parseBusinessConfig, servicesSchema } from "@/core/config-schema";
import { clavesDeUnidades, conStockPorOpcion, filasDeStock, guardarUnidades, sinNumeros } from "@/core/catalogo/stock-opcion";
import { pausarSiCatalogoVacio, puedeActivarse, quitarProductos } from "@/core/catalogo/eliminar";
import { combinarCatalogo, MAX_FILAS_IMPORTACION } from "@/core/catalogo/importar";
import { esMonedaPrincipal, monedasExtraDe } from "@/core/moneda";
import { cambiarModoDeVenta } from "@/core/catalogo/modo-venta";
import { limpiarTelefono, tieneCodigoDePais } from "@/core/engine/telefono-duena";
import { invalidateBusinessCache } from "@/businesses/business-cache";
import { cerrarCitaCumplida } from "@/core/engine/appointment-lifecycle";
import { fromRow, toRow } from "@/core/storage/adapters/supabase/leads";
import type { LeadRow } from "@/core/storage/adapters/supabase/api";
import { createInventoryRepository } from "@/core/storage/factory";
import { registrarFallaInventario } from "@/core/storage/salud-inventario";
import type { BusinessConfig, Service } from "@/core/types";
import { formato, textos } from "@/textos";

/** T-131+: textos de esta pantalla en `src/textos/es.json` (acciones.portal). */
const tt = textos.acciones.portal;

export interface ActionState {
  error?: string;
  ok?: string;
}

export async function actualizarConfig(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };

  const slug = String(formData.get("slug") ?? "");
  const configJson = String(formData.get("config") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };

  let json: unknown;
  try {
    json = JSON.parse(configJson);
  } catch {
    return { error: tt.laConfiguracionNoEs };
  }
  const config = parseBusinessConfig(json);
  if (!config) return { error: tt.laConfiguracionNoCumple };

  // El slug del motor no se cambia desde el editor (identifica leads/sesiones).
  config.slug = slug;

  const supabase = await createUserClient();
  // T-224: las unidades se cambian en el Catálogo; aquí solo se crean las
  // filas que falten y la config se guarda sin números.
  const { data: actualNegocio } = await supabase.from("negocios").select("id").eq("slug", slug).maybeSingle();
  if (!actualNegocio?.id) return { error: tt.negocioNoEncontradoO };
  try {
    config.services = await unidadesYCatalogo(actualNegocio.id as string, config.services, new Set());
  } catch (err) {
    registrarFallaInventario("guardar las unidades de la configuración", err);
    return { error: tt.noSeGuardaronLasUnidades };
  }
  const { data, error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("slug", slug)
    .select("id");
  if (error) return { error: formato(tt.noSePudoGuardar, { message: error.message }) };
  if (!data?.length) return { error: tt.negocioNoEncontradoO };

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}`);
  revalidatePath(`/portal/negocios/${slug}/editar`);
  return { ok: tt.configuracionGuardadaElAsistente };
}

/** Claves de la config que los editores del portal pueden modificar. */
const PATCH_KEYS = [
  "services",
  // T-110: los interruptores de referencia y detalles (Configuración).
  "catalogo",
  "horarios",
  "ai",
  "direccion",
  // T-162: la moneda del negocio, elegida por la dueña en Configuración.
  "currency",
  // T-163: otras monedas que acepta (cada producto pone su precio en ellas).
  "monedasExtra",
  // T-177: la tasa del día (1 US$ = X en la moneda principal).
  "tasaDolar",
  // T-154: lo que se le pide al cliente después de aprobar el pago.
  "datosPostPago",
  "personas",
  "messages",
  "pedidos",
  "notifyPhoneNumber",
  "pagos",
  "avisos",
  // T-111: lo manda la tarjeta "Seguimiento automático" (T-106). Sin esta
  // clave el portal decía "guardada" y el cambio se perdía en silencio.
  "seguimientos",
  // Resumen del día por WhatsApp a la dueña (tarjeta de Notificaciones).
  "resumenDiario",
  // T-240: cuándo retoma el asistente un chat que la dueña atendió desde la app.
  "relevoMinutos",
] as const;

/**
 * Guarda una sección de la config del negocio (catálogo, citas, respuestas,
 * configuración). Recibe un patch JSON con un subconjunto de claves permitidas,
 * lo mezcla sobre la config actual y valida el resultado completo con Zod.
 */
export async function guardarConfigParcial(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };

  const slug = String(formData.get("slug") ?? "");
  const patchJson = String(formData.get("patch") ?? "");
  // T-225: la versión del negocio con la que se abrió la pantalla (su `updated_at`).
  const version = String(formData.get("version") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };

  let patch: Record<string, unknown>;
  try {
    patch = JSON.parse(patchJson) as Record<string, unknown>;
  } catch {
    return { error: tt.losCambiosNoSon };
  }

  const supabase = await createUserClient();
  const { data: negocio } = await supabase
    .from("negocios")
    .select("id, config, updated_at")
    .eq("slug", slug)
    .maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!actual || !negocio?.id) return { error: tt.negocioNoEncontradoO2 };
  // T-225: cada pantalla guarda su copia de una parte de la config encima de
  // lo que haya. Si el negocio cambió desde que se abrió (otra pestaña, una
  // respuesta en Preguntas), guardar borraría ese cambio sin avisar: no se
  // guarda nada y se le pide recargar. Sin versión (una pestaña abierta antes
  // de este cambio) se guarda como antes.
  const cambio = Boolean(version) && Date.parse(version) !== Date.parse(String(negocio.updated_at));
  if (cambio) return { error: tt.cambioMientrasEditaba };

  const merged: Record<string, unknown> = { ...actual };
  // T-162: solo las monedas soportadas (el schema del config admite cualquier
  // texto por compatibilidad con plantillas viejas; aquí no se deja inventar).
  if ("currency" in patch && !esMonedaPrincipal(patch.currency)) {
    return { error: tt.monedaNoValida };
  }
  for (const key of PATCH_KEYS) {
    if (key in patch) merged[key] = patch[key];
  }
  // T-225: Citas y reservas solo cambia qué servicios se agendan. Antes mandaba
  // el catálogo entero con la copia que tenía al abrirse, y guardar el horario
  // revertía precios o productos cambiados en el Catálogo mientras tanto.
  if (patch.reservables && typeof patch.reservables === "object" && !("services" in patch)) {
    const reservables = patch.reservables as Record<string, unknown>;
    merged.services = actual.services.map((s) =>
      typeof reservables[s.id] === "boolean" ? { ...s, reservable: reservables[s.id] as boolean } : s,
    );
  }
  // T-146: guardar el catálogo cierra el "Deshacer" de una eliminación: si
  // no, deshacer después volvería a una versión vieja y se perderían estos cambios.
  if ("services" in patch && actual.respaldoCatalogo?.motivo === "eliminacion") delete merged.respaldoCatalogo;
  // T-167: si sus productos se venden o se agendan. Va aparte del bloque
  // `catalogo` porque, al cambiarlo, se aplica también a cada producto.
  if (patch.modoVenta === "pedido" || patch.modoVenta === "cita") {
    Object.assign(merged, cambiarModoDeVenta(merged as unknown as BusinessConfig, patch.modoVenta));
  }

  // T-173: el número de avisos se guarda solo con dígitos ("+57 300 111 2233"
  // → "573001112233"), que es como WhatsApp manda al remitente.
  if ("notifyPhoneNumber" in patch) merged.notifyPhoneNumber = limpiarTelefono(patch.notifyPhoneNumber as string | undefined);
  // T-236: sin el código del país, Meta no entrega ningún aviso y la dueña no
  // se entera (el error queda en el servidor). Mejor no guardar y decírselo.
  if ("notifyPhoneNumber" in patch && merged.notifyPhoneNumber && !tieneCodigoDePais(merged.notifyPhoneNumber as string)) {
    return { error: tt.numeroSinCodigoDePais };
  }

  // T-163: las extras nunca repiten la principal (si la dueña cambió la
  // moneda principal a una que estaba marcada como extra, se saca de extras).
  if (Array.isArray(merged.monedasExtra)) {
    const extras = monedasExtraDe(String(merged.currency), merged.monedasExtra as string[]);
    merged.monedasExtra = extras.length > 0 ? extras : undefined;
  }

  // T-179: con unidades por talla, el total es la suma y se quitan las tallas
  // que el producto ya no tiene. Se hace antes de Zod para validar lo que se guarda.
  if (Array.isArray(merged.services)) merged.services = (merged.services as Service[]).map(conStockPorOpcion);

  const config = parseBusinessConfig(merged);
  if (!config) return { error: formato(tt.noSePudoGuardarMotivo, { motivo: motivoConfigInvalida(merged) ?? tt.cambiosNoCumplenForma }) };
  config.slug = slug; // el slug del motor nunca cambia desde los editores
  // T-146: si quitó el último producto a mano, el asistente se pausa.
  const quedoVacio = pausarSiCatalogoVacio(config);

  // T-224: las unidades van PRIMERO a `inventario` (la única fuente) y la
  // config se guarda sin números. Si las unidades fallan no se guarda nada y
  // la dueña lo ve: antes el error se tragaba y decía "Guardado".
  if ("services" in patch) {
    const editadas = Array.isArray(patch.unidadesEditadas)
      ? new Set((patch.unidadesEditadas as unknown[]).filter((c): c is string => typeof c === "string"))
      : new Set<string>();
    try {
      config.services = await unidadesYCatalogo(negocio.id as string, config.services, editadas);
    } catch (err) {
      registrarFallaInventario("guardar las unidades del catálogo", err);
      return { error: tt.noSeGuardaronLasUnidades };
    }
  }

  // T-225: el update solo aplica si nadie cambió el negocio entre la lectura
  // de arriba y este momento (dos guardados casi a la vez).
  const { data, error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("slug", slug)
    .eq("updated_at", negocio.updated_at as string)
    .select("id");
  if (error) return { error: formato(tt.noSePudoGuardar, { message: error.message }) };
  if (!data?.length) return { error: tt.cambioMientrasEditaba };

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}`, "layout");
  return { ok: quedoVacio ? tt.guardadoCatalogoVacio : tt.guardadoElAsistenteYa };
}

/**
 * T-117: guarda una importación masiva de productos (pantalla "Importar
 * productos"). El navegador ya leyó el archivo y mandó los productos; aquí
 * NO se confía en eso: se validan otra vez con `servicesSchema`, se combinan
 * con el catálogo ACTUAL de la base (no con el que vio la dueña, que pudo
 * cambiar) y la config entera pasa por Zod antes de escribir (regla 5).
 * Antes de cambiar nada se guarda el catálogo anterior para poder deshacer.
 */
export async function importarProductos(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };

  let crudos: unknown;
  try {
    crudos = JSON.parse(String(formData.get("productos") ?? ""));
  } catch {
    return { error: tt.losProductosNoLlegaron };
  }
  const importados = servicesSchema.safeParse(crudos);
  if (!importados.success) return { error: tt.elArchivoNoTrae };
  if (importados.data.length > MAX_FILAS_IMPORTACION) {
    return { error: formato(tt.maximoMaxFilasImportacion, { MAX_FILAS_IMPORTACION }) };
  }

  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!actual || !negocio?.id) return { error: tt.negocioNoEncontradoO2 };

  // T-144: solo si el archivo traía columnas de mayor; si no, se respetan los cargados a mano.
  const { catalogo, resumen, tocados } = combinarCatalogo(actual.services, importados.data, {
    conPreciosMayor: formData.get("conPreciosMayor") === "1",
  });
  const config = parseBusinessConfig({
    ...actual,
    services: catalogo.map(conStockPorOpcion),
    respaldoCatalogo: { fecha: new Date().toISOString(), services: actual.services.map(sinNumeros), motivo: "importacion" },
  });
  if (!config) return { error: tt.noSePudoImportar };
  config.slug = slug;

  // T-224: las unidades del archivo son un dato solo para los productos que
  // venían en él. Antes de pisarlas se guardan las que había, para "Deshacer".
  const delArchivo = new Set(tocados);
  const editadas = new Set(config.services.filter((s) => delArchivo.has(s.id)).flatMap(clavesDeUnidades));
  try {
    const enInventario = editadas.size ? await createInventoryRepository().getStock(negocio.id as string, [...editadas]) : {};
    // Un producto de un catálogo de antes de T-224 puede no tener fila: su
    // número de antes está en la config. La fila, si existe, manda.
    const legado = Object.fromEntries(actual.services.flatMap(filasDeStock).filter((f) => editadas.has(f.clave)).map((f) => [f.clave, f.stock]));
    const previas = { ...legado, ...enInventario };
    if (config.respaldoCatalogo && Object.keys(previas).length) config.respaldoCatalogo.unidades = previas;
    config.services = await unidadesYCatalogo(negocio.id as string, config.services, editadas);
  } catch (err) {
    registrarFallaInventario("guardar las unidades al importar", err);
    return { error: tt.noSeGuardaronLasUnidades };
  }

  const { data, error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("slug", slug)
    .select("id");
  if (error) return { error: formato(tt.noSePudoImportar2, { message: error.message }) };
  if (!data?.length) return { error: tt.negocioNoEncontradoO };

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}`, "layout");
  return {
    ok: formato(tt.listoNuevosNuevosActualizados, { nuevos: resumen.nuevos, actualizados: resumen.actualizados, sinCambios: resumen.sinCambios }),
  };
}

/** T-117: vuelve el catálogo a como estaba antes de la última importación. */
export async function deshacerImportacion(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!actual || !negocio?.id) return { error: tt.negocioNoEncontradoO2 };
  if (!actual.respaldoCatalogo) return { error: tt.noHayNingunaImportacion };

  const config = parseBusinessConfig({ ...actual, services: actual.respaldoCatalogo.services, respaldoCatalogo: undefined });
  if (!config) return { error: tt.noSePudoDeshacer };
  config.slug = slug;
  delete config.respaldoCatalogo;

  // T-224: vuelven las unidades que había antes de importar.
  try {
    const previas = actual.respaldoCatalogo.unidades ?? {};
    const inventario = createInventoryRepository();
    if (Object.keys(previas).length) {
      await inventario.setStockMany(negocio.id as string, Object.entries(previas).map(([clave, stock]) => ({ clave, stock })));
    }
    config.services = await unidadesYCatalogo(negocio.id as string, config.services, new Set());
  } catch (err) {
    registrarFallaInventario("devolver las unidades al deshacer una importación", err);
    return { error: tt.noSeGuardaronLasUnidades };
  }

  const { data, error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("slug", slug)
    .select("id");
  if (error) return { error: formato(tt.noSePudoDeshacer2, { message: error.message }) };
  if (!data?.length) return { error: tt.negocioNoEncontradoO };

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}`, "layout");
  // T-146: el mismo "deshacer" sirve para una importación y para una eliminación.
  const pausado = config.botActivo === false;
  return {
    ok:
      actual.respaldoCatalogo.motivo === "eliminacion"
        ? tt.listoVolvieronLosProductos + (pausado ? tt.sigueEnPausa : "")
        : tt.listoElCatalogoVolvio,
  };
}

/**
 * T-146: elimina varios productos de una vez. Antes guarda el catálogo como
 * estaba (`respaldoCatalogo`), así la dueña puede deshacerlo con el mismo
 * botón que deshace una importación. Si no queda ninguno, el asistente se
 * pausa: sin productos no tiene nada que ofrecer.
 */
export async function eliminarProductos(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };
  let ids: string[];
  try {
    const crudos: unknown = JSON.parse(String(formData.get("ids") ?? "[]"));
    ids = Array.isArray(crudos) ? crudos.filter((x): x is string => typeof x === "string") : [];
  } catch {
    ids = [];
  }
  if (ids.length === 0) return { error: tt.elijaQueEliminar };

  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!actual || !negocio?.id) return { error: tt.negocioNoEncontradoO2 };

  const { restantes, eliminados } = quitarProductos(actual.services, ids);
  if (eliminados === 0) return { error: tt.elijaQueEliminar };
  const config = parseBusinessConfig({
    ...actual,
    services: restantes,
    respaldoCatalogo: { fecha: new Date().toISOString(), services: actual.services.map(sinNumeros), motivo: "eliminacion" },
  });
  if (!config) return { error: tt.noSePudoValidar };
  config.slug = slug;
  const quedoVacio = pausarSiCatalogoVacio(config);
  // T-224: las filas de los eliminados se quedan en el inventario (si se
  // deshace, vuelven con sus unidades); el resto se guarda sin números.
  try {
    config.services = await unidadesYCatalogo(negocio.id as string, config.services, new Set());
  } catch (err) {
    registrarFallaInventario("guardar las unidades al eliminar productos", err);
    return { error: tt.noSeGuardaronLasUnidades };
  }

  const { data, error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("slug", slug)
    .select("id");
  if (error) return { error: formato(tt.noSePudoEliminar, { message: error.message }) };
  if (!data?.length) return { error: tt.negocioNoEncontradoO };

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}`, "layout");
  const mensaje = eliminados === 1 ? tt.eliminados.uno : formato(tt.eliminados.varios, { n: eliminados });
  return { ok: mensaje + (quedoVacio ? tt.eliminadosPausa : "") };
}

/**
 * T-224: guarda las unidades del catálogo en `inventario` (la única fuente, en
 * una sola operación) y devuelve los productos SIN números, que es como van a
 * `negocios.config`. Lanza si el inventario falla: quien llama no guarda la
 * config y se lo dice a la dueña. Un catálogo de antes de T-224 trae los
 * números viejos: las claves sin fila se crean con ellos, y desde ahí la
 * config ya no los tiene.
 */
async function unidadesYCatalogo(
  negocioId: string,
  services: Service[],
  editadas: ReadonlySet<string> | "conNumeros",
): Promise<Service[]> {
  await guardarUnidades(createInventoryRepository(), negocioId, services, editadas);
  return services.map(sinNumeros);
}

/** Toggle "Bot activo / Pausa" de la topbar del panel. */
export async function toggleBotActivo(formData: FormData): Promise<void> {
  const me = await getUserRole();
  if (!me) return;

  const slug = String(formData.get("slug") ?? "");
  const next = String(formData.get("next") ?? "") === "true";
  if (!slug) return;

  const supabase = await createUserClient();
  const { data: negocio } = await supabase
    .from("negocios")
    .select("config")
    .eq("slug", slug)
    .maybeSingle();
  const config = parseBusinessConfig(negocio?.config);
  if (!config) return;
  // T-146: sin productos no se enciende; el aviso del portal explica por qué.
  if (next && !puedeActivarse(config)) return;

  config.botActivo = next;
  await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("slug", slug);

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}`, "layout");
}

/**
 * Cierre manual de una cita ya cumplida (T-20), desde la sección Citas del
 * portal. Reutiliza `cerrarCitaCumplida` (`core/engine/appointment-lifecycle.ts`)
 * — la misma función que usa el cierre automático — así "cerrar una cita"
 * tiene una sola definición, la use el camino automático o el manual.
 *
 * Usa `createUserClient()` (no la service role del bot): RLS
 * (`leads_own`/`leads_own_update`, migración 0008) garantiza que el dueño
 * solo pueda leer y cerrar leads de SUS propios negocios.
 */
export async function marcarAtendido(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };

  const leadId = String(formData.get("leadId") ?? "");
  if (!leadId) return { error: tt.faltaLaCita };

  const supabase = await createUserClient();
  const { data: row } = await supabase
    .from("leads")
    .select("*")
    .eq("id", leadId)
    .maybeSingle();
  if (!row) return { error: tt.citaNoEncontradaO };

  const lead = fromRow(row as LeadRow);
  if (lead.stage !== "datos_completos") {
    return { error: tt.estaCitaNoEsta };
  }

  let cerrado;
  try {
    cerrado = cerrarCitaCumplida(lead, new Date());
  } catch (err) {
    return { error: formato(tt.noSePudoCerrar, { valor1: err instanceof Error ? err.message : String(err) }) };
  }

  const { data, error } = await supabase
    .from("leads")
    .update(toRow(cerrado, (row as LeadRow).negocio_id ?? undefined))
    .eq("id", leadId)
    .select("id");
  if (error) return { error: formato(tt.noSePudoCerrar2, { message: error.message }) };
  if (!data?.length) return { error: tt.citaNoEncontradaO };

  revalidatePath(`/portal/negocios/${lead.businessSlug}/citas`);
  return { ok: tt.citaMarcadaComoAtendida };
}

export async function actualizarWhatsapp(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };

  const slug = String(formData.get("slug") ?? "");
  const phoneNumberId = String(formData.get("whatsapp_phone_number_id") ?? "").trim();
  if (!slug) return { error: tt.faltaElNegocio };

  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("negocios")
    .update({
      whatsapp_phone_number_id: phoneNumberId || null,
      updated_at: new Date().toISOString(),
    })
    .eq("slug", slug)
    .select("id");
  if (error) {
    return {
      error: error.code === "23505"
        ? tt.esePhoneNumberId
        : formato(tt.noSePudoGuardar, { message: error.message }),
    };
  }
  if (!data?.length) return { error: tt.negocioNoEncontradoO };

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}/editar`);
  return { ok: tt.conexionDeWhatsappActualizada };
}

/**
 * Guarda las credenciales de Wompi (T-24.6). Van en columnas propias de
 * `negocios` — nunca en `config` — porque `configuracion/page.tsx` selecciona
 * `config` entero y se lo pasa a un componente cliente para editarlo; ahí
 * adentro cualquier secreto quedaría visible en el navegador (ver el
 * comentario largo en `types.ts#PagosConfig.wompi` y la migración 0014).
 *
 * Por eso esta action NUNCA lee las credenciales existentes de vuelta — el
 * formulario siempre arranca vacío — y solo actualiza los campos que vengan
 * con contenido: dejar uno en blanco no borra lo que ya estaba guardado, así
 * el dueño puede rotar una sola llave sin tener a mano las otras dos.
 */
export async function actualizarWompi(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };

  const slug = String(formData.get("slug") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };

  const campos: Record<string, string> = {
    wompi_public_key: "public_key",
    wompi_integrity_secret: "integrity_secret",
    wompi_events_secret: "events_secret",
  };
  const patch: Record<string, string> = {};
  for (const [columna, campo] of Object.entries(campos)) {
    const valor = String(formData.get(campo) ?? "").trim();
    if (!valor) continue;
    const error = errorLlaveWompi(campo as CampoWompi, valor);
    if (error) return { error };
    patch[columna] = valor;
  }
  if (Object.keys(patch).length === 0) {
    return { error: tt.completeAlMenosUn };
  }

  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("negocios")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("slug", slug)
    .select("id");
  if (error) return { error: formato(tt.noSePudoGuardar, { message: error.message }) };
  if (!data?.length) return { error: tt.negocioNoEncontradoO };

  invalidateBusinessCache();
  return { ok: tt.credencialesDeWompiGuardadas };
}

// ── T-45: QR de cobro ────────────────────────────────────────────────────────

const BUCKET_QR = "pagos-qr";
const TIPOS_QR: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** Ruta dentro del bucket a partir de la URL pública, para borrar el QR anterior. */
function rutaQr(url: string | undefined): string | null {
  const marca = `/${BUCKET_QR}/`;
  const i = url?.indexOf(marca) ?? -1;
  return url && i >= 0 ? url.slice(i + marca.length) : null;
}

/**
 * Cambia `pagos.qrUrl` del negocio (o lo quita con `null`) pasando por Zod,
 * y borra la imagen anterior. Se lee y escribe con el cliente de la dueña:
 * si el negocio no es suyo, RLS no devuelve nada y no se toca el bucket.
 */
async function guardarQr(
  slug: string,
  subir: ((negocioId: string) => Promise<string | { error: string }>) | null,
): Promise<ActionState> {
  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!negocio || !actual) return { error: tt.negocioNoEncontradoO };

  const admin = createAdminClient();
  if (!admin) return { error: tt.faltaConfigurarSupabaseEn };

  let qrUrl: string | undefined;
  if (subir) {
    const subido = await subir(negocio.id as string);
    if (typeof subido !== "string") return subido;
    qrUrl = subido;
  }

  const config = parseBusinessConfig({ ...actual, pagos: { ...actual.pagos, qrUrl } });
  if (!config) return { error: tt.noSePudoValidar };
  const { error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("id", negocio.id);
  if (error) return { error: formato(tt.noSePudoGuardar, { message: error.message }) };

  // Best-effort: si falla, queda un archivo huérfano en el bucket, nada más.
  const anterior = rutaQr(actual.pagos?.qrUrl);
  if (anterior) await admin.storage.from(BUCKET_QR).remove([anterior]);

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}/configuracion`);
  return { ok: qrUrl ? tt.qrGuardadoElAsistente : tt.qrQuitado };
}

export async function subirQrPago(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  const archivo = formData.get("qr");
  if (!slug) return { error: tt.faltaElNegocio };
  if (!(archivo instanceof File) || archivo.size === 0) return { error: tt.elijaLaImagenDel };
  const ext = TIPOS_QR[archivo.type];
  if (!ext) return { error: tt.elQrTieneQue };
  if (archivo.size > MAX_QR_BYTES) return { error: tt.laImagenPesaMas };

  return guardarQr(slug, async (negocioId) => {
    const admin = createAdminClient()!;
    // Nombre nuevo en cada subida: WhatsApp y los navegadores cachean por URL,
    // y con el mismo nombre el cliente podría recibir el QR viejo.
    const ruta = `${negocioId}/qr-${Date.now()}.${ext}`;
    const { error } = await admin.storage
      .from(BUCKET_QR)
      .upload(ruta, archivo, { contentType: archivo.type, upsert: false });
    if (error) return { error: formato(tt.noSePudoSubir, { message: error.message }) };
    return admin.storage.from(BUCKET_QR).getPublicUrl(ruta).data.publicUrl;
  });
}

export async function quitarQrPago(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };
  return guardarQr(slug, null);
}

// ── T-203: foto de un producto ───────────────────────────────────────────────

const BUCKET_PRODUCTOS = "productos";

/**
 * T-203: permiso firmado para que el navegador suba la foto (ya reducida)
 * directo al bucket, igual que el catálogo en PDF (T-158). Devuelve también
 * el link público: el editor lo pone en el producto y se guarda con el resto
 * del catálogo, que pasa por Zod como siempre.
 */
export async function prepararSubidaFoto(
  slug: string,
  bytes: number,
): Promise<{ ruta: string; token: string; url: string } | { error: string }> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  if (!Number.isFinite(bytes) || bytes <= 0) return { error: tt.elijaLaFoto };
  if (bytes > MAX_FOTO_PRODUCTO_BYTES) return { error: tt.laFotoPesaMas };

  // Con el cliente de la dueña: RLS solo le deja ver SUS negocios.
  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id").eq("slug", slug).maybeSingle();
  if (!negocio) return { error: tt.negocioNoEncontradoO };

  const admin = createAdminClient();
  if (!admin) return { error: tt.faltaConfigurarSupabaseEn };
  // Nombre nuevo en cada subida: WhatsApp cachea por URL.
  const ruta = `${negocio.id as string}/foto-${Date.now()}.jpg`;
  if (!rutaFotoValida(ruta, negocio.id as string)) return { error: tt.negocioNoEncontradoO };
  const { data, error } = await admin.storage.from(BUCKET_PRODUCTOS).createSignedUploadUrl(ruta);
  if (error || !data) return { error: formato(tt.noSePudoSubir2, { message: error?.message ?? "" }) };
  return { ruta, token: data.token, url: admin.storage.from(BUCKET_PRODUCTOS).getPublicUrl(ruta).data.publicUrl };
}

// ── T-121: catálogo en PDF ───────────────────────────────────────────────────

const BUCKET_CATALOGOS = "catalogos";

/** Ruta dentro del bucket a partir de la URL pública, para borrar el PDF anterior. */
function rutaCatalogo(url: string | undefined): string | null {
  const marca = `/${BUCKET_CATALOGOS}/`;
  const i = url?.indexOf(marca) ?? -1;
  return url && i >= 0 ? url.slice(i + marca.length) : null;
}

/**
 * T-158: permiso firmado para que el navegador suba el PDF DIRECTO al bucket.
 * El archivo ya no pasa por este servidor: así no choca con el límite de las
 * Server Actions (un catálogo de 24 MB rompía la pantalla) ni ocupa la
 * memoria del VPS. El permiso sirve para UNA ruta de este negocio; lo que
 * llegue ahí se revisa de nuevo en `guardarCatalogoPdf` antes de usarlo.
 */
export async function prepararSubidaCatalogo(
  slug: string,
  bytes: number,
): Promise<{ ruta: string; token: string } | { error: string }> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  if (!Number.isFinite(bytes) || bytes <= 0) return { error: tt.elijaElPdfDel };
  if (bytes > MAX_CATALOGO_PDF_BYTES) return { error: tt.elPdfPesaMas };

  // Con el cliente de la dueña: RLS solo le deja ver SUS negocios.
  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id").eq("slug", slug).maybeSingle();
  if (!negocio) return { error: tt.negocioNoEncontradoO };

  const admin = createAdminClient();
  if (!admin) return { error: tt.faltaConfigurarSupabaseEn };
  // Nombre nuevo en cada subida: WhatsApp cachea por URL, y con el mismo
  // nombre el cliente podría recibir el catálogo viejo.
  const ruta = `${negocio.id as string}/catalogo-${Date.now()}.pdf`;
  const { data, error } = await admin.storage.from(BUCKET_CATALOGOS).createSignedUploadUrl(ruta);
  if (error || !data) return { error: formato(tt.noSePudoSubir2, { message: error?.message ?? "" }) };
  return { ruta, token: data.token };
}

/**
 * T-158: lo que el navegador subió, ¿es un PDF dentro del tope? Se pide solo
 * el principio del archivo (5 bytes): alcanza para ver "%PDF-" y el
 * `Content-Range` trae el tamaño total, sin bajar 24 MB al servidor.
 */
async function revisarPdfSubido(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-4" }, cache: "no-store" });
    if (!res.ok) return false;
    const cabecera = new Uint8Array(await res.arrayBuffer()).slice(0, 5);
    const total = totalDeContentRange(res.headers.get("content-range")) ?? Number(res.headers.get("content-length"));
    return String.fromCharCode(...cabecera) === "%PDF-" && total > 0 && total <= MAX_CATALOGO_PDF_BYTES;
  } catch {
    return false;
  }
}

/**
 * Sube (o reemplaza) el PDF y guarda nombre e interruptor. Sin archivo nuevo
 * solo cambia el nombre o el interruptor del que ya estaba. Mismo esquema que
 * el QR: lee y escribe con el cliente de la dueña (RLS), sube con service
 * role y todo el config pasa por Zod antes de tocar la base.
 */
export async function guardarCatalogoPdf(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };
  const enviarAlSaludar = formData.get("enviarAlSaludar") === "on";
  // T-158: el PDF ya lo subió el navegador (ver `prepararSubidaCatalogo`);
  // aquí llega solo la ruta, junto con el nombre original del archivo.
  const rutaSubida = String(formData.get("rutaSubida") ?? "").trim();
  const nombreSubido = String(formData.get("nombreSubido") ?? "").trim();
  const hayArchivo = rutaSubida !== "";

  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!negocio || !actual) return { error: tt.negocioNoEncontradoO };
  if (!hayArchivo && !actual.catalogoPdf) return { error: tt.elijaElPdfDel };
  if (hayArchivo && !rutaCatalogoValida(rutaSubida, negocio.id as string)) return { error: tt.elCatalogoTieneQue };

  // El nombre lo ve el cliente en el chat: si la dueña no escribió uno, se
  // usa el del archivo que subió (o el que ya tenía).
  const nombreArchivo =
    String(formData.get("nombreArchivo") ?? "").trim() ||
    (hayArchivo ? nombreSubido : actual.catalogoPdf?.nombreArchivo) ||
    tt.catalogoPdf;

  const admin = createAdminClient();
  if (!admin) return { error: tt.faltaConfigurarSupabaseEn };

  let url = actual.catalogoPdf?.url;
  if (hayArchivo) {
    url = admin.storage.from(BUCKET_CATALOGOS).getPublicUrl(rutaSubida).data.publicUrl;
    // El bucket ya solo acepta "application/pdf" y hasta 30 MB, pero ese
    // tipo lo declara el navegador: se mira el contenido de verdad. Si no es
    // un PDF, se borra para que el bucket público no sirva otra cosa.
    if (!(await revisarPdfSubido(url))) {
      await admin.storage.from(BUCKET_CATALOGOS).remove([rutaSubida]);
      return { error: tt.elCatalogoTieneQue };
    }
  }

  const config = parseBusinessConfig({ ...actual, catalogoPdf: { url, nombreArchivo, enviarAlSaludar } });
  if (!config) return { error: tt.noSePudoValidar2 };
  const { error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("id", negocio.id);
  if (error) return { error: formato(tt.noSePudoGuardar, { message: error.message }) };

  // Best-effort: si falla, queda un archivo huérfano en el bucket, nada más.
  const anterior = hayArchivo ? rutaCatalogo(actual.catalogoPdf?.url) : null;
  if (anterior) await admin.storage.from(BUCKET_CATALOGOS).remove([anterior]);

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}/configuracion`);
  return { ok: hayArchivo ? tt.catalogoGuardado : tt.cambiosDelCatalogoGuardados };
}

export async function quitarCatalogoPdf(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };
  const slug = String(formData.get("slug") ?? "");
  if (!slug) return { error: tt.faltaElNegocio };

  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  const actual = parseBusinessConfig(negocio?.config);
  if (!negocio || !actual) return { error: tt.negocioNoEncontradoO };

  const config = parseBusinessConfig({ ...actual, catalogoPdf: undefined });
  if (!config) return { error: tt.noSePudoValidar };
  const { error } = await supabase
    .from("negocios")
    .update({ config, updated_at: new Date().toISOString() })
    .eq("id", negocio.id);
  if (error) return { error: formato(tt.noSePudoGuardar, { message: error.message }) };

  const anterior = rutaCatalogo(actual.catalogoPdf?.url);
  const admin = createAdminClient();
  if (anterior && admin) await admin.storage.from(BUCKET_CATALOGOS).remove([anterior]);

  invalidateBusinessCache();
  revalidatePath(`/portal/negocios/${slug}/configuracion`);
  return { ok: tt.catalogoQuitadoElAsistente };
}
