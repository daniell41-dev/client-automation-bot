"use client";

/**
 * Shell del back office: sidebar oscuro (night #2A0F2E) para distinguirlo del
 * portal + topbar con título por sección. Nav PLATAFORMA: Negocios, Usuarios,
 * Rubros (plantillas), Leads, Respuestas; pie con "Ver portal cliente" y logout.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  Inbox,
  Layers,
  LogOut,
  MessagesSquare,
  Store,
  Users,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { textos } from "@/textos";

/** T-131+: textos de esta pantalla en `src/textos/es.json` (backoffice.menu). */
const tt = textos.backoffice.menu;

const NAV = [
  { href: "/backoffice/negocios", label: tt.secciones.negocios.titulo, Icon: Store },
  { href: "/backoffice/usuarios", label: tt.secciones.usuarios.titulo, Icon: Users },
  { href: "/backoffice/rubros", label: tt.secciones.rubros.titulo, Icon: Layers },
  { href: "/backoffice/leads", label: tt.secciones.leads.titulo, Icon: Inbox },
  // T-237: qué respondió el asistente en los chats reales (registro de turnos).
  { href: "/backoffice/turnos", label: tt.secciones.turnos.titulo, Icon: MessagesSquare },
];

const SUBTITLES: Record<string, { title: string; subtitle: string }> = {
  "/backoffice/negocios": { title: tt.secciones.negocios.titulo, subtitle: tt.secciones.negocios.subtitulo },
  "/backoffice/usuarios": { title: tt.secciones.usuarios.titulo, subtitle: tt.secciones.usuarios.subtitulo },
  "/backoffice/rubros": { title: tt.secciones.rubros.titulo, subtitle: tt.secciones.rubros.subtitulo },
  "/backoffice/asignaciones": {
    title: tt.secciones.asignaciones.titulo,
    subtitle: tt.secciones.asignaciones.subtitulo,
  },
  "/backoffice/leads": { title: tt.secciones.leads.titulo, subtitle: tt.secciones.leads.subtitulo },
  "/backoffice/turnos": { title: tt.secciones.turnos.titulo, subtitle: tt.secciones.turnos.subtitulo },
};

export function BackofficeShell({
  userEmail,
  signOutAction,
  children,
}: {
  userEmail: string;
  signOutAction: () => Promise<void>;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const current =
    Object.entries(SUBTITLES).find(([href]) => pathname.startsWith(href))?.[1] ??
    SUBTITLES["/backoffice/negocios"];

  return (
    <div className="flex min-h-screen bg-canvas">
      {/* ── Sidebar oscuro ── */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[250px] flex-col bg-bo-sidebar md:flex">
        <div className="px-5 pb-4 pt-5">
          <Logo variant="dark" caption={tt.backOffice} />
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2">
          <p className="px-2.5 pb-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-white/40">{tt.plataforma}</p>
          {NAV.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              className={`mb-0.5 flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-sm font-semibold transition-colors ${
                pathname.startsWith(href)
                  ? "bg-white/10 text-white"
                  : "text-white/60 hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon className="h-[18px] w-[18px]" />
              {label}
            </Link>
          ))}
        </nav>

        <div className="space-y-3 border-t border-white/10 p-4">
          <Link
            href="/portal"
            className="flex items-center gap-2.5 rounded-[10px] bg-white/5 px-2.5 py-2 text-sm font-semibold text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ArrowLeftRight className="h-4 w-4" />{tt.verPortalCliente}</Link>
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-white">
              {userEmail.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-sm font-semibold text-white">
                {userEmail}
              </span>
              <span className="block text-xs text-white/50">{tt.administrador}</span>
            </span>
            <form action={signOutAction}>
              <button
                type="submit"
                aria-label={tt.cerrarSesion}
                className="text-white/50 transition-colors hover:text-white"
              >
                <LogOut className="h-[18px] w-[18px]" />
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* ── Contenido ── */}
      <div className="flex min-w-0 flex-1 flex-col md:pl-[250px]">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-line bg-surface px-5">
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-[17px] font-extrabold text-ink">
              {current.title}
            </h1>
            <p className="hidden truncate text-xs text-ink-soft sm:block">
              {current.subtitle}
            </p>
          </div>
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-bo-sidebar text-xs font-bold text-white">
            {userEmail.slice(0, 2).toUpperCase()}
          </span>
        </header>

        <main className="flex-1 overflow-y-auto overflow-x-hidden p-5">
          {children}
        </main>
      </div>

      {/* ── Nav móvil ── */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-white/10 bg-bo-sidebar md:hidden">
        {NAV.map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-semibold ${
              pathname.startsWith(href) ? "text-white" : "text-white/50"
            }`}
          >
            <Icon className="h-5 w-5" />
            {label.split(" ")[0]}
          </Link>
        ))}
      </nav>
    </div>
  );
}
