/**
 * Portal · Resumen del negocio: KPIs, checklist "Completá tu bot" y
 * conversaciones recientes.
 */

import { cuentasDeConfig } from "@/core/engine/datos-pago";
import { tieneCodigoDePais } from "@/core/engine/telefono-duena";
import { contarPorOrigen } from "@/core/engine/origen";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createUserClient } from "@/lib/supabase/server";
import { parseBusinessConfig } from "@/core/config-schema";
import { Card, EmptyState, Pill, StatCard } from "@/components/ui";
import { inicioDelDia, ventasDelDia, type PedidoVenta } from "@/core/engine/ventas-del-dia";
import { CheckCircle2, Circle } from "lucide-react";
import { LeTocaAUsted } from "@/components/le-toca-a-usted";
import { armarPendientes, formatoMonto, type AtencionInicio, type PedidoInicio } from "@/lib/inicio-portal";
import { inicioPausasVigentes } from "@/core/engine/atencion-humana";
import { formato, textos } from "@/textos";

/** T-131+: textos de esta pantalla en `src/textos/es.json` (portal.inicio). */
const tt = textos.portal.inicio;

export const dynamic = "force-dynamic";

interface SesionRow {
  contact: string;
  updated_at: string;
  history: { role: string; text: string; timestamp?: string }[];
}

export default async function ResumenPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createUserClient();

  const { data: negocio } = await supabase
    .from("negocios")
    .select("id, config, whatsapp_phone_number_id")
    .eq("slug", slug)
    .maybeSingle();
  if (!negocio) notFound();
  const config = parseBusinessConfig(negocio.config);

  // Medianoche de Colombia (el servidor corre en UTC; con setHours(0) el
  // "hoy" empezaba a las 7 p. m. del día anterior).
  const hoy = inicioDelDia(new Date(), config?.timezone ?? "America/Bogota");

  const [{ data: leads }, { data: sesiones }, { data: conOrigen }, { data: pedidosPendientes }, { data: pedidosHoy }, { data: atenciones }] = await Promise.all([
    supabase.from("leads").select("state, stage").eq("business_slug", slug),
    supabase
      .from("sesiones")
      .select("contact, updated_at, history")
      .eq("business_slug", slug)
      .order("updated_at", { ascending: false })
      .limit(20),
    // T-120: consulta aparte de la de arriba para que, sin la migración
    // 0030, falle solo el conteo por anuncio y no los KPIs.
    supabase.from("leads").select("origen").eq("business_slug", slug).not("origen", "is", null),
    // Lo mismo que "Le toca a usted" del inicio: con un solo negocio la
    // dueña entra directo acá, así que los pendientes tienen que estar arriba.
    supabase
      .from("pedidos")
      .select("negocio_id, numero, cliente, total, monto_pagado, moneda, estado, created_at, devolucion_estado, comprobantes(*)")
      .eq("negocio_id", negocio.id)
      .or("estado.eq.por_verificar,devolucion_estado.in.(pendiente,pidiendo_cuenta)")
      .limit(200),
    // Lo vendido hoy (ver core/engine/ventas-del-dia.ts).
    supabase
      .from("pedidos")
      .select("estado, total, moneda, created_at, items")
      .eq("negocio_id", negocio.id)
      .gte("created_at", hoy.toISOString())
      .limit(1000),
    // T-155: consulta aparte, como la de anuncios: sin la migración 0033 falla solo esta.
    supabase
      .from("leads")
      .select("business_slug, contact, name, atencion_humana_desde, atencion_humana_hasta")
      .eq("business_slug", slug)
      .gte("atencion_humana_desde", inicioPausasVigentes(new Date())),
  ]);
  const ventas = ventasDelDia((pedidosHoy ?? []) as unknown as PedidoVenta[], hoy);
  const pendientes = armarPendientes(
    (pedidosPendientes ?? []) as unknown as PedidoInicio[],
    [{ id: negocio.id, slug, nombre: config?.name ?? slug }],
    (atenciones ?? []) as AtencionInicio[],
  );
  const porAnuncio = contarPorOrigen(((conOrigen ?? []) as { origen: unknown }[]).map((l) => l.origen));

  // KPIs
  const mensajesHoy = ((sesiones ?? []) as SesionRow[]).reduce((acc, s) => {
    const turns = Array.isArray(s.history)
      ? s.history.filter((t) => t.timestamp && new Date(t.timestamp) >= hoy).length
      : 0;
    return acc + turns;
  }, 0);
  const citas = (leads ?? []).filter((l) => l.state === "agendado").length;
  const total = (leads ?? []).length;
  const resueltas = (leads ?? []).filter((l) => l.stage === "datos_completos").length;
  const pctResueltas = total > 0 ? Math.round((resueltas / total) * 100) : 0;

  // Checklist "Completá tu bot"
  const checklist = [
    { label: tt.checklist.catalogo, done: (config?.services.length ?? 0) > 0 },
    { label: tt.checklist.horarios, done: (config?.horarios?.length ?? 0) > 0 },
    { label: tt.checklist.respuestas, done: Boolean(config?.ai?.knowledge?.trim()) },
    // T-42: sin su número, la dueña nunca se entera de un pedido; y si cobra
    // con comprobante, sin datos de pago el bot le pide plata al cliente sin
    // decirle a dónde mandarla.
    // T-236: un número sin código del país no recibe nada: no cuenta como hecho.
    { label: tt.checklist.whatsappAvisos, done: tieneCodigoDePais(config?.notifyPhoneNumber) },
    ...(config?.pagos?.requiereComprobante
      ? [{ label: tt.checklist.cuentas, done: cuentasDeConfig(config.pagos).length > 0 }]
      : []),
    { label: tt.checklist.whatsappConectado, done: Boolean(negocio.whatsapp_phone_number_id) },
  ];
  const done = checklist.filter((c) => c.done).length;

  const recientes = ((sesiones ?? []) as SesionRow[]).slice(0, 3);

  return (
    <div className="mx-auto max-w-[860px] space-y-5 fade-up">
      <LeTocaAUsted pendientes={pendientes} />

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label={tt.mensajesHoy} value={String(mensajesHoy)} delta={tt.vsAyer} />
        <StatCard
          label={tt.citasAgendadas}
          value={String(citas)}
          delta={citas > 0 ? `${citas} en total` : undefined}
        />
        <StatCard
          label={tt.resueltasPorElAsistente}
          value={`${pctResueltas}%`}
          delta={tt.sinIntervencion}
        />
        <StatCard
          label={tt.vendidoHoy}
          value={ventas.total === null ? "—" : formatoMonto(ventas.total, ventas.moneda ?? config?.currency ?? "COP")}
          delta={
            ventas.masPedido
              ? formato(tt.loMasPedido, { producto: ventas.masPedido.nombre })
              : ventas.porAprobar > 0
                ? formato(tt.porAprobar, { n: ventas.porAprobar })
                : tt.soloPedidosAprobados
          }
          deltaTone="neutral"
        />
      </div>

      {/* Completá tu bot */}
      <Card
        title={tt.completeSuAsistenteVirtual}
        subtitle={tt.cuantoMasCompletesMejor}
        action={
          <span className="font-display text-sm font-bold text-primary">
            {done}/{checklist.length}
          </span>
        }
      >
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${(done / checklist.length) * 100}%` }}
          />
        </div>
        <ul className="space-y-2.5">
          {checklist.map((item) => (
            <li key={item.label} className="flex items-center gap-2.5 text-sm">
              {item.done ? (
                <CheckCircle2 className="h-5 w-5 text-success" />
              ) : (
                <Circle className="h-5 w-5 text-line-input" />
              )}
              <span className={item.done ? "text-ink" : "text-ink-mid"}>
                {item.label}
              </span>
            </li>
          ))}
        </ul>
        {!negocio.whatsapp_phone_number_id && (
          <p className="mt-3 text-[13px] text-ink-soft">{tt.elAsistenteQuedaApagado}</p>
        )}
        {/* T-16: "Respuestas y flujos" está oculta — el conocimiento del bot
            se muda a Configuración en T-17, así que apunta ahí de una vez
            en vez de a una ruta que el cliente ya no puede alcanzar. */}
        <Link
          href={`/portal/negocios/${slug}/${done < 2 ? "catalogo" : "configuracion"}`}
          className="mt-4 block rounded-[10px] bg-primary-tint py-2.5 text-center text-sm font-bold text-primary transition-colors hover:bg-primary hover:text-white"
        >{tt.continuarConfiguracion}</Link>
      </Card>

      {/* T-120: cuántos clientes trajo cada anuncio. Solo aparece cuando
          hay al menos uno: a quien no pauta no le dice nada. */}
      {porAnuncio.length > 0 && (
        <Card title={tt.clientesPorAnuncio} subtitle={tt.quienesEscribieronDesdeUn}>
          <ul className="divide-y divide-line">
            {porAnuncio.map((fila) => (
              <li key={fila.clave} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0 truncate text-ink">{fila.etiqueta}</span>
                <span className="shrink-0 font-bold tabular-nums text-ink">
                  {fila.clientes} {fila.clientes === 1 ? tt.cliente : tt.clientes}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Conversaciones recientes: preview informativo, sin link — la
          sección "Conversaciones" está oculta (T-16). */}
      <Card title={tt.conversacionesRecientes}>
        {recientes.length === 0 ? (
          <EmptyState
            title={tt.aunNoHayConversaciones}
            subtitle={tt.cuandoSusClientesEscriban}
          />
        ) : (
          <ul className="divide-y divide-line">
            {recientes.map((s) => {
              const last = s.history[s.history.length - 1];
              return (
                <li key={s.contact} className="flex items-center gap-3 py-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-xs font-bold text-primary">
                    {s.contact.slice(-2)}
                  </span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink">
                        {s.contact}
                      </span>
                      <Pill tone={last?.role === "assistant" ? "success" : "info"}>
                        {last?.role === "assistant" ? tt.asistente : tt.cliente2}
                      </Pill>
                    </span>
                    <span className="block truncate text-[13px] text-ink-soft">
                      {last?.text ?? "—"}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-ink-soft">
                    {new Date(s.updated_at).toLocaleTimeString("es-CO", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

// T-71: el nombre de la pestaña ("Inicio · Aurela"); la plantilla vive en el layout raíz.
export const metadata = { title: textos.portal.titulosPestana.inicio };
