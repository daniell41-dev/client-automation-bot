/**
 * Back office · Respuestas (T-237): qué respondió el asistente en los chats
 * reales, sacado de `turnos_ia` (se guarda 30 días, solo lo ve el admin).
 *
 * Sirve para dos cosas: ver de un vistazo si la IA está fallando (caídas al
 * motor guiado, respuestas frenadas por el filtro) y encontrar los chats de
 * los que salen los casos nuevos del examen. Por eso el filtro por defecto
 * es "todos" pero hay un atajo a "solo los que tuvieron problemas".
 */

import { createUserClient } from "@/lib/supabase/server";
import { DataTable } from "@/components/data-table";
import { Pill, StatCard } from "@/components/ui";
import { esProblema, porcentaje, resumirTurnos, type FilaTurno } from "@/core/ia/resumen-turnos";
import { formato, textos } from "@/textos";

const tt = textos.backoffice.turnos;

export const dynamic = "force-dynamic";

/** Cuántas filas se listan: más no se alcanza a revisar, y la página sigue liviana. */
const LIMITE_LISTA = 100;

interface TurnoListado extends FilaTurno {
  id: string;
  negocio_id: string;
  contacto: string;
  created_at: string;
  mensaje: string;
  respuesta: string;
  acciones: string[] | null;
  modelo: string | null;
}

function fecha(iso: string): string {
  return new Date(iso).toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function corto(texto: string, max = 140): string {
  return texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;
}

export default async function TurnosPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const negocio = typeof params.negocio === "string" && params.negocio ? params.negocio : undefined;
  const soloProblemas = params.filtro === "problemas";

  const supabase = await createUserClient();
  const hace7Dias = new Date();
  hace7Dias.setDate(hace7Dias.getDate() - 7);

  let resumenQuery = supabase
    .from("turnos_ia")
    .select("modo, motivo_fallback, bloqueos, reemplazada, tokens_in, ms")
    .gte("created_at", hace7Dias.toISOString())
    .limit(20000);
  let listaQuery = supabase
    .from("turnos_ia")
    .select("id, negocio_id, contacto, created_at, mensaje, respuesta, modo, motivo_fallback, acciones, bloqueos, reemplazada, tokens_in, ms, modelo")
    .order("created_at", { ascending: false })
    // Con el filtro de problemas se trae más, porque el filtro se aplica acá:
    // en PostgREST "reemplazada OR bloqueos no vacío OR motivo no nulo" es
    // incómodo de escribir y fácil de equivocar.
    .limit(soloProblemas ? LIMITE_LISTA * 10 : LIMITE_LISTA);
  if (negocio) {
    resumenQuery = resumenQuery.eq("negocio_id", negocio);
    listaQuery = listaQuery.eq("negocio_id", negocio);
  }

  const [{ data: resumenFilas, error: errorResumen }, { data: listaFilas, error: errorLista }, { data: negocios }] =
    await Promise.all([resumenQuery, listaQuery, supabase.from("negocios").select("id, slug, nombre:config->>name").order("slug")]);

  const nombres = new Map(
    ((negocios ?? []) as { id: string; slug: string; nombre: string | null }[]).map((n) => [n.id, n.nombre ?? n.slug]),
  );
  const resumen = resumirTurnos((resumenFilas ?? []) as FilaTurno[]);
  const lista = ((listaFilas ?? []) as TurnoListado[]).filter((t) => !soloProblemas || esProblema(t)).slice(0, LIMITE_LISTA);
  const sinTabla = Boolean(errorResumen || errorLista);

  return (
    <div className="mx-auto max-w-[1100px] space-y-5 fade-up">
      <form method="get" className="flex flex-wrap items-center gap-2 text-sm">
        <select name="negocio" defaultValue={negocio ?? ""} className="rounded-lg border border-line bg-surface px-3 py-2 text-ink">
          <option value="">{tt.todosLosNegocios}</option>
          {[...nombres].map(([id, nombre]) => (
            <option key={id} value={id}>
              {nombre}
            </option>
          ))}
        </select>
        <select name="filtro" defaultValue={soloProblemas ? "problemas" : ""} className="rounded-lg border border-line bg-surface px-3 py-2 text-ink">
          <option value="">{tt.todos}</option>
          <option value="problemas">{tt.soloProblemas}</option>
        </select>
        <button type="submit" className="rounded-lg bg-ink px-4 py-2 font-semibold text-white">
          {tt.filtrar}
        </button>
      </form>

      {sinTabla ? (
        <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-mid">{tt.sinTabla}</p>
      ) : (
        <>
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-ink-soft">{tt.ultimos7Dias}</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <StatCard label={tt.turnos} value={String(resumen.total)} />
            <StatCard label={tt.conIa} value={porcentaje(resumen.conIa, resumen.total)} deltaTone="neutral" />
            <StatCard label={tt.fallas} value={String(resumen.fallas)} deltaTone="neutral" />
            <StatCard label={tt.frenadas} value={String(resumen.frenadas)} deltaTone="neutral" />
            <StatCard label={tt.tokensPromedio} value={resumen.tokensPromedio.toLocaleString("es-CO")} deltaTone="neutral" />
            <StatCard label={tt.demoraPromedio} value={`${(resumen.msPromedio / 1000).toFixed(1)} s`} deltaTone="neutral" />
          </div>

          <p className="text-sm text-ink-mid">{formato(tt.mostrando, { n: lista.length })}</p>
          <DataTable
            headers={tt.encabezados}
            emptyText={tt.sinTurnos}
            rows={lista.map((t) => ({
              key: t.id,
              cells: [
                <span key="f" className="whitespace-nowrap text-ink-mid">
                  {fecha(t.created_at)}
                </span>,
                <span key="n" className="font-bold text-ink">
                  {nombres.get(t.negocio_id) ?? "—"}
                </span>,
                <span key="c" className="whitespace-nowrap text-ink-mid">
                  {t.contacto}
                </span>,
                <span key="m" className="text-ink" title={t.mensaje}>
                  {corto(t.mensaje)}
                </span>,
                <span key="r" className="text-ink-mid" title={t.respuesta}>
                  {t.respuesta ? corto(t.respuesta) : tt.sinRespuesta}
                </span>,
                <div key="d" className="flex min-w-[160px] flex-col items-start gap-1">
                  <div className="flex flex-wrap gap-1">
                    <Pill tone={t.modo === "agente" ? "success" : "neutral"}>{t.modo === "agente" ? tt.agente : tt.guiado}</Pill>
                    {t.motivo_fallback && <Pill tone="warn">{tt.falla}</Pill>}
                    {(t.bloqueos?.length ?? 0) > 0 && <Pill tone="warn">{tt.frenada}</Pill>}
                    {t.modo === "agente" && t.reemplazada && <Pill tone="info">{tt.cambiada}</Pill>}
                  </div>
                  {(t.acciones?.length ?? 0) > 0 && (
                    <span className="text-xs text-ink-soft">
                      {tt.acciones}: {t.acciones!.join(", ")}
                    </span>
                  )}
                  {(t.bloqueos?.length ?? 0) > 0 && <span className="text-xs text-ink-soft">{t.bloqueos!.join(", ")}</span>}
                  {t.motivo_fallback && <span className="text-xs text-ink-soft">{t.motivo_fallback}</span>}
                  {t.modo === "agente" && (
                    <span className="text-xs text-ink-soft">
                      {t.tokens_in.toLocaleString("es-CO")} tokens · {(t.ms / 1000).toFixed(1)} s
                    </span>
                  )}
                </div>,
              ],
            }))}
          />
        </>
      )}
    </div>
  );
}
