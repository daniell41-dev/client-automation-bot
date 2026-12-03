"use client";

/**
 * Shell del panel del portal: sidebar 250px + topbar 64px + tab bar móvil.
 *
 * Server-driven: recibe el negocio activo, la lista de negocios (switcher) y
 * el usuario; las mutaciones (toggle del bot, logout) son Server Actions.
 * En <768px el sidebar se oculta y aparece la tab bar inferior del handoff.
 */

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  ChevronsUpDown,
  LayoutGrid,
  LogOut,
  MessageCircle,
  MessagesSquare,
  ShoppingBag,
  SlidersHorizontal,
  ClipboardList,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { RubroTile, catalogLabel } from "@/components/rubro-visual";
import { Pill } from "@/components/ui";
import { seccionVisible, type PortalSeccion } from "@/config/portal-scope";
import type { CatalogoConfig } from "@/core/types";
import { formato, textos } from "@/textos";

export interface ShellNegocio {
  slug: string;
  nombre: string;
  rubro: string;
  /** T-21: forma del catálogo de este negocio — ver `CatalogoConfig`. */
  catalogo?: CatalogoConfig;
  botActivo: boolean;
  /** T-38: si vende algo (ítems de modo "pedido"); solo entonces se muestra el panel de pedidos. */
  vendePedidos?: boolean;
  /** T-146: sin productos el asistente está en pausa y no se puede activar. */
  catalogoVacio?: boolean;
  /** T-147: consultas a la IA del mes contra el tope del plan (solo del negocio abierto). */
  topeIa?: { usadas: number; tope: number; agotado: boolean; cerca: boolean };
}

const tx = textos.portal.menu;

/**
 * T-73: en la barra de abajo del celular entran hasta 6 accesos en 320 px.
 * Con los nombres largos, "Citas y reservas" se partía en dos líneas y
 * "Configuración" tocaba el borde. T-130: por sección, no por etiqueta.
 */
const ETIQUETA_CORTA: Partial<Record<PortalSeccion, string>> = tx.seccionesCortas;

/** T-130: los dos grupos del menú lateral, con su título del JSON de textos. */
const GRUPOS = ["gestion", "atencion"] as const;

export function PortalShell({
  negocio,
  negocios,
  userEmail,
  toggleBotAction,
  signOutAction,
  children,
}: {
  negocio: ShellNegocio;
  negocios: ShellNegocio[];
  userEmail: string;
  toggleBotAction: (formData: FormData) => Promise<void>;
  signOutAction: () => Promise<void>;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const base = `/portal/negocios/${negocio.slug}`;
  // T-16: cada ítem lleva su `seccion` para poder filtrarlo contra el
  // alcance v1 (ver src/config/portal-scope.ts) — código y rutas de las
  // secciones ocultas siguen acá, solo dejan de listarse.
  const navCompleto: {
    href: string;
    label: string;
    Icon: typeof LayoutGrid;
    group: (typeof GRUPOS)[number];
    seccion: PortalSeccion;
  }[] = [
    { href: base, label: tx.secciones.resumen, Icon: LayoutGrid, group: "gestion", seccion: "resumen" },
    {
      href: `${base}/catalogo`,
      label: catalogLabel(negocio.rubro, negocio.catalogo),
      Icon: ShoppingBag,
      group: "gestion",
      seccion: "catalogo",
    },
    ...(negocio.vendePedidos
      ? [
          {
            href: `${base}/pedidos`,
            label: tx.secciones.pedidos,
            Icon: ClipboardList,
            group: "atencion" as const,
            seccion: "pedidos" as const,
          },
        ]
      : []),
    {
      href: `${base}/citas`,
      label: tx.secciones.citas,
      Icon: CalendarDays,
      group: "gestion",
      seccion: "citas",
    },
    {
      href: `${base}/respuestas`,
      label: tx.secciones.respuestas,
      Icon: MessageCircle,
      group: "gestion",
      seccion: "respuestas",
    },
    {
      href: `${base}/conversaciones`,
      label: tx.secciones.conversaciones,
      Icon: MessagesSquare,
      group: "atencion",
      seccion: "conversaciones",
    },
    {
      href: `${base}/configuracion`,
      label: tx.secciones.configuracion,
      Icon: SlidersHorizontal,
      group: "atencion",
      seccion: "configuracion",
    },
  ];
  // T-16: código y rutas de las secciones ocultas siguen en el repo, solo
  // dejan de listarse acá (ver src/config/portal-scope.ts).
  const nav = navCompleto.filter((item) => seccionVisible(item.seccion));

  const isActive = (href: string) =>
    href === base ? pathname === base : pathname.startsWith(href);

  const current = nav.find((item) => isActive(item.href));

  // T-130: por sección (antes por etiqueta, que se rompía si cambiaba el texto).
  const subtitles: Partial<Record<PortalSeccion, string>> = {
    ...tx.subtitulos,
    resumen: formato(tx.subtitulos.resumen, { negocio: negocio.nombre }),
  };

  // Tab bar móvil (T-16): antes tenía 4 accesos fijos del handoff (2 a
  // secciones que ahora están ocultas). Reusa `nav` ya filtrado en vez de
  // mantener una segunda lista — así Configuración (que el handoff no
  // incluía en mobile) queda alcanzable ahí también, y no hay que tocar dos
  // listas cada vez que se oculta/reactiva una sección (T-20 reactivó Citas).
  const mobileTabs = nav;

  return (
    <div className="flex min-h-screen bg-canvas">
      {/* ── Sidebar ── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[250px] flex-col border-r border-line bg-surface md:flex">
        <div className="px-5 pb-2 pt-5">
          <Link href="/portal">
            <Logo />
          </Link>
        </div>

        {/* Switcher de negocio */}
        <div className="relative px-3 pt-3">
          <button
            type="button"
            onClick={() => setSwitcherOpen((v) => !v)}
            className="flex w-full items-center gap-2.5 rounded-xl border border-line p-2.5 text-left transition-colors hover:bg-surface-3"
          >
            <RubroTile rubroNombre={negocio.rubro} size="sm" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-sm font-bold text-ink">
                {negocio.nombre}
              </span>
              <span className="block text-xs text-ink-soft">{negocio.rubro}</span>
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-ink-soft" />
          </button>

          {switcherOpen && (
            <div className="pop-in absolute inset-x-3 top-full z-40 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-lift">
              {negocios.map((n) => (
                <Link
                  key={n.slug}
                  href={`/portal/negocios/${n.slug}`}
                  onClick={() => setSwitcherOpen(false)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-surface-3 ${
                    n.slug === negocio.slug ? "bg-primary-tint" : ""
                  }`}
                >
                  <RubroTile rubroNombre={n.rubro} size="sm" />
                  <span className="min-w-0 leading-tight">
                    <span className="block truncate text-sm font-semibold text-ink">
                      {n.nombre}
                    </span>
                    <span className="block text-xs text-ink-soft">{n.rubro}</span>
                  </span>
                </Link>
              ))}
              <Link
                href="/portal"
                onClick={() => setSwitcherOpen(false)}
                className="block border-t border-line px-3 py-2.5 text-sm font-semibold text-primary hover:bg-surface-3"
              >
                {tx.verTodosLosRubros}
              </Link>
            </div>
          )}
        </div>

        {/* Navegación */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          {GRUPOS.map((group) => (
            <div key={group} className="mb-4">
              <p className="px-2.5 pb-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink-soft">
                {tx.grupos[group]}
              </p>
              {nav
                .filter((item) => item.group === group)
                .map(({ href, label, Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    className={`mb-0.5 flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-sm font-semibold transition-colors ${
                      isActive(href)
                        ? "bg-primary-tint text-primary-hover"
                        : "text-ink-mid hover:bg-surface-3 hover:text-ink"
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                    {label}
                  </Link>
                ))}
            </div>
          ))}
        </nav>

        {/* Pie: usuario + logout */}
        <div className="flex items-center gap-2.5 border-t border-line p-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
            {userEmail.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-sm font-semibold text-ink">
              {userEmail}
            </span>
            <span className="block text-xs text-ink-soft">{tx.rolDuena}</span>
          </span>
          <form action={signOutAction}>
            <button
              type="submit"
              aria-label={tx.cerrarSesion}
              className="text-ink-soft transition-colors hover:text-ink"
            >
              <LogOut className="h-[18px] w-[18px]" />
            </button>
          </form>
        </div>
      </aside>

      {/* ── Contenido ── */}
      <div className="flex min-w-0 flex-1 flex-col md:pl-[250px]">
        {/* Topbar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-line bg-surface px-5">
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-[17px] font-extrabold text-ink">
              {current?.label ?? tx.panel}
            </h1>
            <p className="hidden truncate text-xs text-ink-soft sm:block">
              {(current && subtitles[current.seccion]) ?? negocio.nombre}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* Toggle del bot */}
            <form action={toggleBotAction}>
              <input type="hidden" name="slug" value={negocio.slug} />
              <input
                type="hidden"
                name="next"
                value={(!negocio.botActivo).toString()}
              />
              <button type="submit" title={tx.pausarActivar}>
                <Pill tone={negocio.botActivo ? "success" : "warn"} dot>
                  {negocio.botActivo ? tx.asistenteActivo : tx.asistenteEnPausa}
                </Pill>
              </button>
            </form>

            {/* T-125: aquí iba una campana con un punto naranja fijo, del diseño
                original. No abría nada ni avisaba de nada real, así que la dueña
                creía tener avisos sin leer. Vuelve cuando haya notificaciones. */}
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
              {userEmail.slice(0, 2).toUpperCase()}
            </span>
          </div>
        </header>

        {/* Área scrolleable */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-5 pb-24 md:pb-5">
          {/* T-146: en todas las pantallas del negocio, para que se vea dónde esté. */}
          {negocio.catalogoVacio && (
            <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-ink">
              <span className="font-semibold">{tx.catalogoVacioPausa}</span>
              <Link href={`/portal/negocios/${negocio.slug}/catalogo`} className="font-bold underline">
                {tx.irAlCatalogo}
              </Link>
            </div>
          )}
          {/* T-147: el tope de IA del plan, antes de que se acabe y cuando se acabó. */}
          {negocio.topeIa?.cerca && (
            <div
              role="status"
              className={`mb-4 rounded-xl px-4 py-3 text-sm ${negocio.topeIa.agotado ? "bg-warn-bg font-semibold text-warn-ink" : "bg-surface-2 text-ink"}`}
            >
              {formato(negocio.topeIa.agotado ? tx.topeIaAgotado : tx.topeIaCerca, {
                usadas: negocio.topeIa.usadas,
                tope: negocio.topeIa.tope,
              })}
            </div>
          )}
          {children}
        </main>
      </div>

      {/* ── Tab bar móvil ── */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface md:hidden">
        {mobileTabs.map(({ href, label, Icon, seccion }) => (
          <Link
            key={href}
            href={href}
            className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 py-2 text-[10.5px] font-semibold ${
              isActive(href) ? "text-primary" : "text-ink-soft"
            }`}
          >
            <Icon className="h-5 w-5" />
            <span className="max-w-full truncate px-0.5">{ETIQUETA_CORTA[seccion] ?? label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
