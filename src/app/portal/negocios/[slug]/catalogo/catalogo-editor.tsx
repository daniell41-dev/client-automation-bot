"use client";

/**
 * Editor del catálogo: lista de ítems + card "Editar producto" + preview de
 * WhatsApp en vivo (cada cambio re-renderiza la tarjeta del teléfono).
 * A <1080px el teléfono se apila debajo del editor.
 */

import { precioConTasa } from "@/core/catalogo/tasa";
import { useActionState, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Check, FileUp, ListChecks, Pencil, Plus, X } from "lucide-react";
import { mostrarDetalles, mostrarReferencia } from "@/core/catalogo-campos";
import { detallesDe, preguntaDetalles } from "@/core/engine/detalles";
import { cambiarStockDeOpcion, claveStock } from "@/core/catalogo/stock-opcion";
import type { CatalogoConfig, Service } from "@/core/types";
import { productosSchema } from "@/core/config-schema";
import { guardarConfigParcial, type ActionState } from "@/app/portal/actions";
import { DeshacerEliminacion, EliminarVarios } from "./eliminar-varios";
import { FotoProducto } from "./foto-producto";
import { Card, EmptyState, SearchInput, Toggle } from "@/components/ui";
import { PhonePreview } from "@/components/phone-preview";
import { catalogCopy, catalogItemLabel, rubroVisual } from "@/components/rubro-visual";
import { formato, textos } from "@/textos";
import { formatoPrecio, simboloMoneda } from "@/core/moneda";

/** T-131+: textos de esta pantalla en `src/textos/es.json` (portal.catalogo). */
const tt = textos.portal.catalogo;

/** "1 producto" / "12 productos". */
const conteoProductos = (n: number) => formato(n === 1 ? tt.conteo.uno : tt.conteo.varios, { n });

const labelCls = "mb-1.5 block text-sm font-semibold text-ink";
const inputCls =
  "input-nexo w-full px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-soft";

/**
 * Un ítem nuevo arranca con duración solo si el rubro muestra ese campo
 * (T-21): en una tienda, un producto recién agregado no tiene por qué nacer
 * con "30 minutos" — nadie se lo va a sacar si no lo ve.
 */
/**
 * T-123: los detalles que se pueden agregar. Lista cerrada a propósito: con
 * texto libre cada dueña escribía "Talla", "tallas" o "Tallaje" y el bot
 * preguntaba distinto en cada producto.
 */
const TIPOS_DETALLE = ["Talla", "Color", "Estilo"];

/**
 * T-143: los precios al mayor con el del escalón `i` cambiado. Se rellena con
 * `null` hasta `largo` para que cada precio quede alineado con su escalón, y
 * sin ningún precio se borra el campo (el producto vuelve a ser solo detal).
 */
function preciosConEscalon(
  actuales: (number | null)[] | undefined,
  largo: number,
  i: number,
  valor: number | null,
): (number | null)[] | undefined {
  const precios = Array.from({ length: largo }, (_, j) => actuales?.[j] ?? null);
  precios[i] = valor;
  return precios.some((p) => p !== null) ? precios : undefined;
}

/** "28, 30,30 , 32" → ["28", "30", "32"]: sin vacíos ni repetidas (sin importar mayúsculas). */
function separarOpciones(texto: string): string[] {
  const vistas = new Set<string>();
  return texto
    .split(",")
    .map((o) => o.trim())
    .filter((o) => {
      const clave = o.toLowerCase();
      if (!o || vistas.has(clave)) return false;
      vistas.add(clave);
      return true;
    });
}

function nuevoItem(n: number, conDuracion: boolean): Service {
  return {
    id: `item-${Date.now()}-${n}`,
    name: "",
    description: "",
    price: 0,
    durationMinutes: conDuracion ? 30 : undefined,
    categoria: "",
    disponible: true,
  };
}

export function CatalogoEditor({
  slug,
  version = "",
  rubro,
  catalogo,
  initialServices,
  unidadesNoLeidas = false,
  currency,
  monedasExtra = [],
  tasaDolar,
  locale,
  botName,
  botActivo,
  ultimaEliminacion,
}: {
  slug: string;
  /** T-225: el `updated_at` del negocio cuando se abrió la pantalla. */
  version?: string;
  rubro: string;
  /** T-21: forma del catálogo de este negocio — qué campos mostrar y cómo llamar a un ítem. */
  catalogo?: CatalogoConfig;
  /** T-224: con las unidades que QUEDAN (leídas de `inventario`, la única fuente). */
  initialServices: Service[];
  /** T-224: no se pudo leer el inventario: los campos de unidades no se pueden cambiar ahora. */
  unidadesNoLeidas?: boolean;
  currency: string;
  /** T-163: otras monedas que acepta el negocio (cada producto pone su precio). */
  monedasExtra?: string[];
  /** T-177: la tasa del día, si el negocio la usa: el precio principal de los productos en dólares se calcula. */
  tasaDolar?: number;
  locale: string;
  botName: string;
  botActivo: boolean;
  /** T-146: la última eliminación de varios productos, para ofrecer deshacerla. */
  ultimaEliminacion?: { fecha: string; cantidad: number } | null;
}) {
  const [services, setServices] = useState<Service[]>(initialServices);
  // T-224: las claves de unidades que la dueña cambió. Solo esas se escriben
  // en el inventario: lo que no tocó lo siguen descontando las ventas aunque
  // guarde otra cosa (el precio, una foto).
  const [unidadesEditadas, setUnidadesEditadas] = useState<Set<string>>(new Set());
  const editarUnidad = (clave: string) => setUnidadesEditadas((prev) => new Set(prev).add(clave));
  const [selectedId, setSelectedId] = useState<string | null>(
    initialServices[0]?.id ?? null,
  );
  const [search, setSearch] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // T-123: el mini formulario de "Agregar detalles" (qué detalle y sus
  // opciones) antes de tocar el +. Lo agregado vive en `Service.detalles`.
  const [borrador, setBorrador] = useState({ tipo: TIPOS_DETALLE[0], opciones: "" });
  // T-124: el detalle que se está editando (se carga en el mismo mini
  // formulario). Guarda también el producto: si la dueña cambia de producto a
  // mitad de una edición, no se debe guardar en el otro.
  const [editando, setEditando] = useState<{ serviceId: string; nombre: string } | null>(null);
  const opcionesRef = useRef<HTMLInputElement>(null);
  const siguienteLibre = (detalles: { nombre: string }[]) =>
    TIPOS_DETALLE.find((t) => !detalles.some((d) => d.nombre === t)) ?? TIPOS_DETALLE[0];
  const agregarDetalle = (service: Service) => {
    const opciones = separarOpciones(borrador.opciones);
    if (opciones.length === 0) return;
    const actuales = detallesDe(service);
    // Editando, se reemplaza ESE detalle en su lugar. Si no, el mismo detalle
    // otra vez reemplaza sus opciones en vez de duplicarlo.
    const nombre = editando?.serviceId === service.id ? editando.nombre : borrador.tipo;
    const existe = actuales.some((d) => d.nombre === nombre);
    const detalles = existe
      ? actuales.map((d) => (d.nombre === nombre ? { nombre: d.nombre, opciones } : d))
      : [...actuales, { nombre, opciones }];
    // `variantes` (T-104) se pasa a `detalles` al primer cambio: un solo lugar.
    patchService(service.id, { detalles, variantes: undefined });
    setEditando(null);
    setBorrador({ tipo: siguienteLibre(detalles), opciones: "" });
    if (fieldErrors.detalles) setFieldErrors((prev) => ({ ...prev, detalles: "" }));
  };
  const editarDetalle = (service: Service, detalle: { nombre: string; opciones: string[] }) => {
    setEditando({ serviceId: service.id, nombre: detalle.nombre });
    setBorrador({ tipo: detalle.nombre, opciones: detalle.opciones.join(", ") });
    opcionesRef.current?.focus();
  };
  const cancelarEdicion = (service: Service) => {
    setEditando(null);
    setBorrador({ tipo: siguienteLibre(detallesDe(service)), opciones: "" });
  };
  const quitarDetalle = (service: Service, nombre: string) => {
    const detalles = detallesDe(service).filter((d) => d.nombre !== nombre);
    patchService(service.id, { detalles: detalles.length > 0 ? detalles : undefined, variantes: undefined });
    if (editando?.serviceId === service.id && editando.nombre === nombre) cancelarEdicion({ ...service, detalles });
  };
  const [state, formAction, pending] = useActionState<ActionState, FormData>(
    guardarConfigParcial,
    {},
  );

  const precio = useMemo(
    () =>
      ({ format: (valor: number) => formatoPrecio(valor, currency, locale) }),
    [locale, currency],
  );

  // T-150: también por referencia ("B536"): con 116 jeans de nombres casi
  // iguales, la referencia es lo que la dueña conoce.
  const visibles = services.filter(
    (s) =>
      !search.trim() ||
      `${s.name} ${s.categoria ?? ""} ${s.referencia ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()),
  );

  // T-150: con muchos productos el editor queda debajo de la lista; al elegir
  // uno, la página baja sola hasta él (sin animación si la persona la desactivó).
  const editorRef = useRef<HTMLDivElement>(null);
  const elegir = (id: string) => {
    setSelectedId(id);
    requestAnimationFrame(() => {
      const sinMovimiento = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      editorRef.current?.scrollIntoView({ behavior: sinMovimiento ? "auto" : "smooth", block: "start" });
    });
  };
  const selected = services.find((s) => s.id === selectedId) ?? null;
  // T-177: el precio principal de este producto lo calcula la tasa del día.
  const conTasa = Boolean(tasaDolar && (selected?.preciosMoneda?.USD ?? 0) > 0);

  // T-146: selección para eliminar varios. "Seleccionar todos" respeta el
  // buscador: con "short" escrito marca solo los shorts (borrar una colección).
  const [seleccionando, setSeleccionando] = useState(false);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [avisoGuardar, setAvisoGuardar] = useState(false);
  // La eliminación se hace en el servidor sobre lo GUARDADO: con cambios sin
  // guardar, esos cambios se perderían sin aviso. Primero se guarda.
  const sinGuardar = JSON.stringify(services) !== JSON.stringify(initialServices);
  const alternar = (id: string) =>
    setSeleccion((prev) => {
      const sig = new Set(prev);
      if (sig.has(id)) sig.delete(id);
      else sig.add(id);
      return sig;
    });
  const todosVisiblesMarcados = visibles.length > 0 && visibles.every((s) => seleccion.has(s.id));
  const marcarVisibles = () =>
    setSeleccion((prev) => {
      const sig = new Set(prev);
      for (const s of visibles) {
        if (todosVisiblesMarcados) sig.delete(s.id);
        else sig.add(s.id);
      }
      return sig;
    });
  const salirSeleccion = () => {
    setSeleccionando(false);
    setSeleccion(new Set());
  };
  // T-124: el detalle en edición, solo si es de ESTE producto.
  const enEdicion = editando && selected && editando.serviceId === selected.id ? editando.nombre : null;

  const patchService = (id: string, patch: Partial<Service>) =>
    setServices((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  // T-21: qué campos tiene sentido pedirle a ESTE rubro. `undefined` en
  // `catalogo.campos` = comportamiento previo a T-21 (mostrar Duración,
  // ocultar Stock) — así ningún rubro ya cargado pierde un campo que ya usaba.
  const mostrarDuracion = catalogo?.campos?.duracion !== false;
  const mostrarStock = catalogo?.campos?.stock === true;
  const escalonesMayor = catalogo?.escalonesMayor ?? [];
  const itemLabel = catalogItemLabel(rubro, catalogo);

  const agregar = () => {
    const item = nuevoItem(services.length + 1, mostrarDuracion);
    setServices((prev) => [...prev, item]);
    setSelectedId(item.id);
  };

  /**
   * Valida el catálogo con el MISMO schema que usa `guardarConfigParcial` en
   * el servidor (T-12) antes de enviarlo — así el error aparece al toque, sin
   * ida y vuelta al servidor. Si algún ítem falla, lo selecciona para que el
   * error se vea en el campo real, no en un aviso genérico.
   */
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    const result = productosSchema.safeParse(services);
    if (result.success) {
      setFieldErrors({});
      return;
    }
    e.preventDefault();
    const first = result.error.issues[0];
    const index = typeof first.path[0] === "number" ? first.path[0] : 0;
    const errors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      if (issue.path[0] === index && typeof issue.path[1] === "string") {
        errors[issue.path[1]] = issue.message;
      }
    }
    setSelectedId(services[index]?.id ?? null);
    setFieldErrors(errors);
  };

  // T-18: el icono de cada ítem usaba SIEMPRE los colores de "gastro"
  // (04-catalogo.png es justo un negocio gastro) — con `rubroVisual` sale
  // del rubro real, como ya hace `RubroTile` en el resto del portal.
  const { bg: iconBg, ink: iconInk } = rubroVisual(rubro);
  const { categoriaPlaceholder, previewSaludo, previewSustantivo, previewCta } =
    catalogCopy(rubro, catalogo);

  return (
    <div className="flex flex-wrap items-start gap-5 fade-up">
      {/* ── Columna de trabajo ── */}
      <div className="min-w-0 flex-[1_1_460px] space-y-4 sm:min-w-[420px]">
        {/* Toolbar */}
        <div className="flex gap-3">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={tt.buscarEnElCatalogo}
            className="flex-1"
          />
          <button
            type="button"
            onClick={agregar}
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-primary px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-primary-hover"
          >
            <Plus className="h-4 w-4" />{tt.agregar}</button>
          {/* T-117: carga masiva desde un archivo, en su propia pantalla. */}
          <Link
            href={`/portal/negocios/${slug}/catalogo/importar`}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-line px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-3"
          >
            <FileUp className="h-4 w-4" />{tt.importar}</Link>
          {/* T-146: eliminar varios productos a la vez. */}
          {services.length > 0 && !seleccionando && (
            <button
              type="button"
              onClick={() => {
                if (sinGuardar) {
                  setAvisoGuardar(true);
                  return;
                }
                setAvisoGuardar(false);
                setSelectedId(null);
                setSeleccionando(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-line px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-surface-3"
            >
              <ListChecks className="h-4 w-4" />
              {tt.eliminarVarios.seleccionar}
            </button>
          )}
        </div>
        {avisoGuardar && sinGuardar && (
          <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink">{tt.eliminarVarios.guardeAntes}</p>
        )}
        {/* T-224: sin el inventario no se muestran unidades inventadas ni se dejan cambiar. */}
        {unidadesNoLeidas && mostrarStock && (
          <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink">{tt.stockReal.noLeidas}</p>
        )}

        {/* T-146: deshacer la última eliminación de varios. */}
        {ultimaEliminacion && !seleccionando && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-4 py-2.5 text-sm text-ink">
            <span>
              {formato(ultimaEliminacion.cantidad === 1 ? tt.eliminarVarios.ultimaEliminacionUno : tt.eliminarVarios.ultimaEliminacion, {
                n: ultimaEliminacion.cantidad,
                fecha: new Date(ultimaEliminacion.fecha).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }),
              })}
            </span>
            <DeshacerEliminacion slug={slug} />
          </div>
        )}

        {seleccionando && visibles.length > 0 && (
          <label className="flex items-center gap-2 text-sm font-semibold text-ink">
            <input type="checkbox" checked={todosVisiblesMarcados} onChange={marcarVisibles} className="h-4 w-4" />
            {todosVisiblesMarcados
              ? tt.eliminarVarios.desmarcar
              : formato(search.trim() ? tt.eliminarVarios.marcarVisibles : tt.eliminarVarios.marcarTodos, { n: visibles.length })}
          </label>
        )}

        {/* T-150: cuántos hay (y cuántos coinciden con la búsqueda). */}
        {services.length > 0 && (
          <p className="text-xs font-semibold text-ink-mid" aria-live="polite">
            {search.trim()
              ? formato(tt.conteo.filtrado, { visibles: visibles.length, conteo: conteoProductos(services.length) })
              : conteoProductos(services.length)}
          </p>
        )}

        {/* Lista de ítems */}
        {visibles.length === 0 ? (
          <EmptyState
            title={search ? tt.sinResultados : tt.suCatalogoEstaVacio}
            subtitle={search ? undefined : formato(tt.agregueSuPrimer, { item: itemLabel.toLowerCase() })}
          />
        ) : (
          // T-150: la lista tiene su propio scroll (alto máximo de una pantalla)
          // para que el editor quede siempre cerca, haya 5 o 500 productos.
          <div className="scroll-aurela max-h-[min(62vh,560px)] space-y-2 overflow-y-auto pr-1">
            {visibles.map((s) => (
              // T-73: la fila era un <button> con el interruptor (otro <button>)
              // adentro: HTML inválido que rompía la hidratación y confundía a los
              // lectores de pantalla. Ahora el contenedor es un div y la parte
              // que selecciona es un botón hermano del interruptor.
              <div
                key={s.id}
                className={`flex w-full items-center gap-3 rounded-xl border p-3 transition-colors ${
                  s.id === selectedId
                    ? "border-primary bg-primary-tint"
                    : "border-line bg-surface hover:bg-surface-3"
                }`}
              >
                <button
                  type="button"
                  onClick={() => (seleccionando ? alternar(s.id) : elegir(s.id))}
                  aria-pressed={seleccionando ? seleccion.has(s.id) : s.id === selectedId}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                {seleccionando && (
                  <input
                    type="checkbox"
                    readOnly
                    tabIndex={-1}
                    checked={seleccion.has(s.id)}
                    className="pointer-events-none h-4 w-4 shrink-0"
                  />
                )}
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] text-sm font-extrabold ${iconBg} ${iconInk}`}
                >
                  {(s.name || "·").slice(0, 1).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-sm font-bold text-ink">
                    {s.name || tt.sinNombre}
                  </span>
                  <span className="block text-[13px] text-ink-soft">
                    {[s.referencia, s.categoria, precio.format(s.price)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                </button>
                <Toggle
                  checked={s.disponible !== false}
                  onChange={(next) => patchService(s.id, { disponible: next })}
                  label={formato(tt.disponibilidadDe, { producto: s.name })}
                />
              </div>
            ))}
          </div>
        )}

        {/* Editar producto */}
        {seleccionando && (
          <EliminarVarios
            slug={slug}
            elegidos={services.filter((s) => seleccion.has(s.id))}
            total={services.length}
            onCancelar={salirSeleccion}
            onListo={salirSeleccion}
          />
        )}

        {selected && !seleccionando && (
          <div ref={editorRef} className="scroll-mt-4">
          <Card
            title={`Editar ${itemLabel.toLowerCase()}`}
            action={
              <span className="flex items-center gap-2 text-sm text-ink-mid">{tt.disponible}<Toggle
                  checked={selected.disponible !== false}
                  onChange={(next) => patchService(selected.id, { disponible: next })}
                />
              </span>
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className={labelCls}>{tt.nombre}</label>
                <input
                  className={`${inputCls} ${fieldErrors.name ? "border-warn-ink" : ""}`}
                  value={selected.name}
                  onChange={(e) => {
                    patchService(selected.id, { name: e.target.value });
                    if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: "" }));
                  }}
                />
                {fieldErrors.name && (
                  <p className="mt-1 text-xs text-warn-ink">{fieldErrors.name}</p>
                )}
              </div>
              <div>
                <label className={labelCls}>{tt.precio}</label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-ink-soft">
                    {/* T-163: "Bs." en un negocio en bolívares, no "$". */}
                    {simboloMoneda(currency)}
                  </span>
                  <input
                    className={`${inputCls} ${simboloMoneda(currency).length > 1 ? "pl-12" : "pl-7"} ${fieldErrors.price ? "border-warn-ink" : ""} ${conTasa ? "bg-surface-3" : ""}`}
                    type="number"
                    min={0}
                    value={selected.price}
                    // T-177: con precio en dólares y tasa del día, este precio se calcula.
                    readOnly={conTasa}
                    onChange={(e) => {
                      patchService(selected.id, { price: Number(e.target.value) });
                      if (fieldErrors.price) setFieldErrors((prev) => ({ ...prev, price: "" }));
                    }}
                  />
                </div>
                {conTasa && (
                  <p className="mt-1 text-xs text-ink-soft">
                    {formato(tt.tasa.calculado, { tasa: `${simboloMoneda(currency)} ${precio.format(tasaDolar!)}` })}
                  </p>
                )}
                {fieldErrors.price && (
                  <p className="mt-1 text-xs text-warn-ink">{fieldErrors.price}</p>
                )}
              </div>
              {/* T-143: un precio por escalón de Configuración, en el mismo orden. */}
              {escalonesMayor.length > 0 && (
                <div className="sm:col-span-2 rounded-xl border border-line p-3">
                  <p className="mb-2 text-sm font-semibold text-ink">{tt.preciosMayor.titulo}</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {escalonesMayor.map((desde, i) => (
                      <div key={desde}>
                        <label className={labelCls}>{formato(tt.preciosMayor.desdeUnidades, { cantidad: desde })}</label>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-ink-soft">
                            {simboloMoneda(currency)}
                          </span>
                          <input
                            className={`${inputCls} ${simboloMoneda(currency).length > 1 ? "pl-12" : "pl-7"}`}
                            type="number"
                            min={0}
                            value={selected.preciosMayor?.[i] ?? ""}
                            placeholder={formato(tt.preciosMayor.alDetal, { precio: precio.format(selected.price) })}
                            onChange={(e) =>
                              patchService(selected.id, {
                                preciosMayor: preciosConEscalon(
                                  selected.preciosMayor,
                                  escalonesMayor.length,
                                  i,
                                  e.target.value === "" ? null : Number(e.target.value),
                                ),
                              })
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">{tt.preciosMayor.ayuda}</p>
                </div>
              )}
              {/* T-163: un precio por cada otra moneda que acepta el negocio. Los pone la dueña. */}
              {monedasExtra.length > 0 && (
                <div className="sm:col-span-2 rounded-xl border border-line p-3">
                  <p className="mb-2 text-sm font-semibold text-ink">{tt.otrasMonedas.titulo}</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {monedasExtra.map((m) => (
                      <div key={m}>
                        <label className={labelCls}>{formato(tt.otrasMonedas.precioEn, { moneda: m })}</label>
                        <div className="relative">
                          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-ink-soft">
                            {simboloMoneda(m)}
                          </span>
                          <input
                            className={`${inputCls} ${simboloMoneda(m).length > 1 ? "pl-14" : "pl-7"}`}
                            type="number"
                            min={0}
                            step="any"
                            value={selected.preciosMoneda?.[m] ?? ""}
                            onChange={(e) => {
                              const resto = Object.fromEntries(Object.entries(selected.preciosMoneda ?? {}).filter(([k]) => k !== m));
                              const valor = e.target.value === "" ? undefined : Number(e.target.value);
                              const nuevos = valor && valor > 0 ? { ...resto, [m]: valor } : resto;
                              patchService(selected.id, {
                                preciosMoneda: Object.keys(nuevos).length > 0 ? nuevos : undefined,
                                // T-177: el precio principal sigue al precio en dólares con la tasa del día.
                                ...(m === "USD" && tasaDolar && valor && valor > 0 && { price: precioConTasa(valor, tasaDolar) }),
                              });
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-ink-soft">{tt.otrasMonedas.ayuda}</p>
                </div>
              )}
              <div>
                <label className={labelCls}>{tt.categoria}</label>
                <input
                  className={inputCls}
                  value={selected.categoria ?? ""}
                  onChange={(e) =>
                    patchService(selected.id, { categoria: e.target.value })
                  }
                  placeholder={categoriaPlaceholder}
                />
              </div>
              {mostrarDuracion && (
                <div>
                  <label className={labelCls}>{tt.duracionMinutos}</label>
                  <input
                    className={inputCls}
                    type="number"
                    min={1}
                    value={selected.durationMinutes ?? ""}
                    onChange={(e) =>
                      patchService(selected.id, {
                        durationMinutes:
                          e.target.value === "" ? undefined : Number(e.target.value),
                      })
                    }
                  />
                </div>
              )}
              {mostrarStock && (
                <div>
                  <label className={labelCls}>{tt.stock}</label>
                  <input
                    className={inputCls}
                    type="number"
                    min={0}
                    value={selected.stock ?? ""}
                    // T-179: con unidades por talla, el total es la suma y no se escribe a mano.
                    readOnly={unidadesNoLeidas || (selected.stockPorOpcion !== undefined && detallesDe(selected).length === 1)}
                    onChange={(e) => {
                      editarUnidad(claveStock(selected.id));
                      patchService(selected.id, {
                        stock: e.target.value === "" ? undefined : Number(e.target.value),
                      });
                    }}
                    placeholder={tt.unidadesDisponibles}
                  />
                  {!unidadesNoLeidas && selected.stock !== undefined && (
                    <p className="mt-1 text-xs text-ink-mid">{tt.stockReal.quedan}</p>
                  )}
                  {selected.stockPorOpcion !== undefined && detallesDe(selected).length === 1 && (
                    <p className="mt-1 text-xs text-ink-mid">
                      {formato(tt.stockPorOpcion.calculado, { detalle: detallesDe(selected)[0].nombre.toLowerCase() })}
                    </p>
                  )}
                </div>
              )}
              {/* T-179: unidades por talla. Solo con UN detalle: con talla y color
                  el stock tendría que ser por combinación (otra tarea). */}
              {mostrarStock && detallesDe(selected).length === 1 && (
                <div className="sm:col-span-2 rounded-xl border border-line p-3">
                  <p className="text-sm font-semibold text-ink">
                    {formato(tt.stockPorOpcion.titulo, { detalle: detallesDe(selected)[0].nombre.toLowerCase() })}
                  </p>
                  <p className="mb-3 text-xs text-ink-mid">
                    {formato(tt.stockPorOpcion.ayuda, { detalle: detallesDe(selected)[0].nombre.toLowerCase() })}
                  </p>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {detallesDe(selected)[0].opciones.map((opcion) => (
                      <label key={opcion} className="flex flex-col gap-1 text-xs font-semibold text-ink-mid">
                        {opcion}
                        <input
                          className={inputCls}
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={selected.stockPorOpcion?.[opcion] ?? ""}
                          readOnly={unidadesNoLeidas}
                          onChange={(e) => {
                            editarUnidad(claveStock(selected.id, opcion));
                            patchService(
                              selected.id,
                              cambiarStockDeOpcion(selected, opcion, e.target.value === "" ? undefined : Math.max(0, Math.floor(Number(e.target.value)))),
                            );
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
              {/* T-104: referencia del mayorista y opciones (tallas, colores…).
                  T-110: solo en los rubros que los usan (o si la dueña los encendió). */}
              {mostrarReferencia(catalogo, selected) && (
              <div>
                <label className={labelCls}>{tt.referenciaOpcional}</label>
                <input
                  className={inputCls}
                  value={selected.referencia ?? ""}
                  onChange={(e) =>
                    patchService(selected.id, { referencia: e.target.value.trim() === "" ? undefined : e.target.value })
                  }
                  placeholder={tt.ej102}
                />
                <p className="mt-1 text-xs text-ink-mid">{tt.elCodigoConEl}</p>
                {fieldErrors.referencia && (
                  <p className="mt-1 text-xs text-warn-ink">{fieldErrors.referencia}</p>
                )}
              </div>
              )}
              {/* T-203: el color como lo dicen las clientas; el asistente lo usa para encontrar el producto. */}
              <div>
                <label className={labelCls}>{tt.colorOpcional}</label>
                <input
                  className={inputCls}
                  value={selected.color ?? ""}
                  maxLength={80}
                  onChange={(e) => patchService(selected.id, { color: e.target.value.trim() === "" ? undefined : e.target.value })}
                  placeholder={tt.colorEjemplo}
                />
                <p className="mt-1 text-xs text-ink-mid">{tt.colorAyuda}</p>
                {fieldErrors.color && <p className="mt-1 text-xs text-warn-ink">{fieldErrors.color}</p>}
              </div>
              {/* T-203: la foto que el asistente manda cuando habla de este producto. */}
              <FotoProducto
                slug={slug}
                foto={selected.foto}
                nombre={selected.name}
                onCambio={(foto) => patchService(selected.id, { foto })}
              />
              {fieldErrors.foto && <p className="-mt-2 text-xs text-warn-ink">{fieldErrors.foto}</p>}
              {/* T-123: "Agregar detalles". Un mini formulario (qué detalle, sus
                  opciones y el +) y abajo la lista de lo agregado. Reemplaza los
                  dos campos de T-104/T-107, que solo permitían una lista: un jean
                  viene en talla Y en color. */}
              {mostrarDetalles(catalogo, selected) && (
              <div className="sm:col-span-2 rounded-xl border border-line p-3">
                <p className="text-sm font-semibold text-ink">{tt.detallesDelProductoOpcional}</p>
                <p className="mb-3 text-xs text-ink-mid">{tt.siElProductoViene}</p>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="sm:w-40">
                    <label className={labelCls} htmlFor="detalle-tipo">{tt.detalle}</label>
                    {/* Editando no se cambia de detalle: guardaría las opciones en otro. */}
                    <select
                      id="detalle-tipo"
                      className={inputCls}
                      value={borrador.tipo}
                      disabled={enEdicion !== null}
                      onChange={(e) => setBorrador((b) => ({ ...b, tipo: e.target.value }))}
                    >
                      {/* Un producto viejo puede tener otro nombre ("Tamaño"): se muestra para editarlo. */}
                      {(enEdicion && !TIPOS_DETALLE.includes(enEdicion) ? [...TIPOS_DETALLE, enEdicion] : TIPOS_DETALLE).map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0 flex-1">
                    <label className={labelCls} htmlFor="detalle-opciones">{tt.opciones}</label>
                    <input
                      id="detalle-opciones"
                      ref={opcionesRef}
                      className={inputCls}
                      value={borrador.opciones}
                      onChange={(e) => setBorrador((b) => ({ ...b, opciones: e.target.value }))}
                      onKeyDown={(e) => {
                        // Enter agrega el detalle en vez de enviar todo el formulario.
                        if (e.key === "Enter") {
                          e.preventDefault();
                          agregarDetalle(selected);
                        }
                      }}
                      placeholder={borrador.tipo === "Talla" ? tt.tallasEjemplo : borrador.tipo === "Color" ? tt.blancoAzulNegro : tt.clasicoSkinny}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => agregarDetalle(selected)}
                    disabled={
                      separarOpciones(borrador.opciones).length === 0 ||
                      (enEdicion === null &&
                        detallesDe(selected).length >= 3 &&
                        !detallesDe(selected).some((d) => d.nombre === borrador.tipo))
                    }
                    aria-label={enEdicion ? formato(tt.guardarCambiosDe, { detalle: enEdicion }) : tt.agregarDetalle}
                    title={enEdicion ? formato(tt.guardarCambiosDe, { detalle: enEdicion }) : tt.agregarDetalle}
                    className="flex h-[42px] w-full shrink-0 items-center justify-center rounded-[10px] bg-primary text-white transition-colors hover:bg-primary-hover disabled:opacity-40 sm:w-[42px]"
                  >
                    {enEdicion ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                  </button>
                </div>
                {enEdicion ? (
                  <p className="mt-1 text-xs text-ink-mid">{tt.editando}<span className="font-semibold text-ink">{enEdicion}</span>{tt.cambieLasOpcionesY}{" "}
                    <button
                      type="button"
                      onClick={() => cancelarEdicion(selected)}
                      className="font-semibold text-primary underline-offset-2 hover:underline"
                    >{tt.cancelar}</button>
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-ink-mid">{tt.opcionesSeparadasPorComa}</p>
                )}

                {detallesDe(selected).length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {detallesDe(selected).map((d) => (
                      <li
                        key={d.nombre}
                        className={`flex items-start justify-between gap-3 rounded-lg border bg-surface-2 px-3 py-2 ${
                          enEdicion === d.nombre ? "border-primary ring-2 ring-primary/15" : "border-line"
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">{d.nombre}</p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {d.opciones.map((o) => (
                              <span key={o} className="rounded-full bg-primary-tint px-2.5 py-0.5 text-xs font-semibold text-primary">
                                {o}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => editarDetalle(selected, d)}
                            aria-label={`Editar ${d.nombre}`}
                            title={`Editar ${d.nombre}`}
                            className="rounded-md p-1 text-ink-mid transition-colors hover:bg-primary-tint hover:text-primary"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => quitarDetalle(selected, d.nombre)}
                            aria-label={`Quitar ${d.nombre}`}
                            title={`Quitar ${d.nombre}`}
                            className="rounded-md p-1 text-ink-mid transition-colors hover:bg-warn-bg hover:text-warn-ink"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {detallesDe(selected).length > 0 && (
                  <p className="mt-3 rounded-lg bg-primary-tint px-3 py-2 text-xs text-ink">{tt.elAsistentePreguntara}{preguntaDetalles(selected, selected.name || "producto")}»
                  </p>
                )}
                {(fieldErrors.detalles || fieldErrors.variantes) && (
                  <p className="mt-1 text-xs text-warn-ink">{fieldErrors.detalles || fieldErrors.variantes}</p>
                )}
              </div>
              )}
              <div className="sm:col-span-2">
                <label className={labelCls}>{tt.descripcion}</label>
                <textarea
                  className={inputCls}
                  rows={3}
                  value={selected.description}
                  onChange={(e) =>
                    patchService(selected.id, { description: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setServices((prev) => prev.filter((s) => s.id !== selected.id));
                  setSelectedId(services.find((s) => s.id !== selected.id)?.id ?? null);
                }}
                className="text-sm font-semibold text-warn-ink hover:underline"
              >{tt.quitarDelCatalogo}</button>
              <p className="hidden text-xs text-ink-soft min-[1080px]:block">{tt.losCambiosSeReflejan}</p>
            </div>
          </Card>
          </div>
        )}

        {/* Guardar (oculto mientras se eligen productos para eliminar: son dos acciones distintas) */}
        <form action={formAction} onSubmit={handleSubmit} noValidate className={seleccionando ? "hidden" : "space-y-3"}>
          <input type="hidden" name="version" value={version} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="patch" value={JSON.stringify({ services, unidadesEditadas: [...unidadesEditadas] })} />
          {state.error && (
            <p className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-ink">
              {state.error}
            </p>
          )}
          {state.ok && (
            <p className="rounded-[10px] bg-success-bg px-3 py-2 text-sm text-success-ink">
              {state.ok}
            </p>
          )}
          {/* T-126: guardar va a la derecha, como cierre del formulario. */}
          <div className="flex sm:justify-end">
            <button
              type="submit"
              disabled={pending}
              className="w-full rounded-[10px] bg-primary py-2.5 text-sm font-bold text-white transition-colors hover:bg-primary-hover disabled:opacity-50 sm:w-auto sm:px-8"
            >
              {pending ? tt.guardando : tt.guardarCambios}
            </button>
          </div>
        </form>
      </div>

      {/* ── Preview ── */}
      <PhonePreview
        botName={botName}
        online={botActivo}
        messages={[
          { role: "in", text: previewSaludo },
          {
            role: "out",
            text: selected?.name
              ? `¡Hola! Le comparto ${previewSustantivo}:`
              : "¡Hola! Este es nuestro catálogo:",
          },
        ]}
        productCard={
          selected
            ? {
                categoria: selected.categoria,
                nombre: selected.name || tt.sinNombre,
                precio: precio.format(selected.price),
                descripcion: selected.description,
                cta: previewCta,
              }
            : undefined
        }
        quickReplies={[tt.vistaPrevia.verMasOpciones, tt.vistaPrevia.hablarConAlguien]}
      />
    </div>
  );
}
