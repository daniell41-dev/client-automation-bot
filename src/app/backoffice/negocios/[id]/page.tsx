/**
 * Back office · Detalle de un negocio: datos editables, pausar/activar el
 * bot y eliminarlo. Mismo patrón de "detalle en su propia ruta" que
 * `/backoffice/rubros/[id]`, no un modal-overlay.
 *
 * Alcance de T-11: identidad + edición + pausar/activar + eliminar. Las
 * métricas del negocio (leads totales, citas del mes, tiempo de respuesta —
 * `18-detalle-negocio.png`) quedan fuera; no hay todavía de dónde sacarlas
 * de forma confiable (ver T-07/T-08 del plan).
 */

import { notFound } from "next/navigation";
import Link from "next/link";
import { createUserClient } from "@/lib/supabase/server";
import { parseBusinessConfig } from "@/core/config-schema";
import { eliminarNegocio, toggleBotActivoNegocio } from "@/app/backoffice/actions";
import { EditarNegocioForm } from "@/app/backoffice/negocios/[id]/editar-negocio-form";
import { ConectarCoexistencia } from "@/app/backoffice/negocios/[id]/conectar-coexistencia";
import { VERSION_GRAPH_COEXISTENCIA } from "@/core/channels/whatsapp/coexistencia";
import { ConfirmDeleteButton } from "@/components/confirm-delete-button";
import { Card, Pill } from "@/components/ui";
import { RubroTile, camposDelNegocio, tipoCitas } from "@/components/rubro-visual";
import { ArrowLeft } from "lucide-react";
import { PillPlan } from "@/components/pill-plan";
import { planDe } from "@/core/planes";
import { textos } from "@/textos";

/** T-131+: textos de esta pantalla en `src/textos/es.json` (backoffice.negocio). */
const tt = textos.backoffice.negocio;

export const dynamic = "force-dynamic";

interface RubroInfo {
  nombre: string;
  template: unknown;
}

export default async function DetalleNegocioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createUserClient();

  const [{ data: negocio }, { data: clientes }] = await Promise.all([
    supabase
      .from("negocios")
      .select(
        "id, slug, config, owner_id, whatsapp_phone_number_id, rubros(nombre, template)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase.from("profiles").select("id, email").eq("role", "cliente"),
  ]);

  if (!negocio) notFound();
  // T-127: el plan en consulta aparte: sin la migración 0032 falla solo esto
  // (se ve Plus) y no la página del negocio.
  const { data: filaPlan } = await supabase.from("negocios").select("plan").eq("id", id).maybeSingle();
  const plan = planDe(filaPlan?.plan);

  const config = parseBusinessConfig(negocio.config);
  if (!config) {
    // Config corrupta: no hay nada seguro que editar automáticamente.
    // El admin puede eliminarlo desde acá igual (la action no depende del parseo).
    return (
      <div className="mx-auto max-w-[760px] space-y-5 fade-up">
        <VolverLink />
        <Card title={negocio.slug} subtitle={tt.laConfiguracionGuardadaNo}>
          <p className="text-sm text-ink-mid">{tt.contacteASoporteTecnico}</p>
          <div className="mt-4">
            <ConfirmDeleteButton
              action={eliminarNegocio}
              hiddenFields={{ id: negocio.id }}
              title={tt.eliminarEsteNegocio}
              description={tt.noSePuedeDeshacer}
              confirmLabel={tt.siEliminarNegocio}
              triggerLabel={tt.eliminarNegocio}
            />
          </div>
        </Card>
      </div>
    );
  }

  const rubro = negocio.rubros as unknown as RubroInfo | null;
  const activo = config.botActivo !== false;
  const campos = camposDelNegocio(rubro?.nombre, rubro?.template);
  const citas = tipoCitas(rubro?.nombre, rubro?.template);

  return (
    <div className="mx-auto max-w-[760px] space-y-5 fade-up">
      <VolverLink />

      <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
        <div className="flex items-center gap-3">
          <RubroTile rubroNombre={rubro?.nombre} size="lg" />
          <div>
            <h1 className="text-[20px] font-extrabold text-ink">{config.name}</h1>
            <p className="text-sm text-ink-mid">
              {rubro?.nombre ?? "—"}{tt.slug}{negocio.slug}
            </p>
            <div className="mt-1.5 flex gap-2">
              <Pill tone={activo ? "success" : "warn"} dot>
                {activo ? tt.activo : tt.pausado}
              </Pill>
              <PillPlan plan={plan} />
            </div>
          </div>
        </div>
        <form action={toggleBotActivoNegocio}>
          <input type="hidden" name="id" value={negocio.id} />
          <input type="hidden" name="next" value={(!activo).toString()} />
          <button
            type="submit"
            className="rounded-[10px] border border-line px-4 py-2 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {activo ? tt.pausarAsistente : tt.activarAsistente}
          </button>
        </form>
      </header>

      <Card title={tt.plantillaHeredada} subtitle={`Citas: ${citas}`}>
        <div className="flex flex-wrap gap-1.5">
          {campos.map((campo) => (
            <span
              key={campo}
              className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-ink-mid"
            >
              {campo}
            </span>
          ))}
        </div>
      </Card>

      <Card title={tt.datosDelNegocio}>
        <EditarNegocioForm
          negocioId={negocio.id}
          nombre={config.name}
          ownerId={negocio.owner_id}
          whatsappId={negocio.whatsapp_phone_number_id ?? ""}
          plan={plan}
          moneda={config.currency}
          clientes={clientes ?? []}
        />
      </Card>

      {/* T-234: el id de la app y de la configuración de Embedded Signup no
          son secretos (Meta los pone en la página), pero se leen en el
          servidor para no exigir un build nuevo al cambiarlos. */}
      <Card title={textos.backoffice.coexistencia.titulo} subtitle={textos.backoffice.coexistencia.subtitulo}>
        <ConectarCoexistencia
          negocioId={negocio.id}
          appId={process.env.META_APP_ID}
          configId={process.env.META_ES_CONFIG_ID}
          version={process.env.META_GRAPH_VERSION || VERSION_GRAPH_COEXISTENCIA}
          numeroActual={negocio.whatsapp_phone_number_id ?? undefined}
        />
      </Card>

      <Card title={tt.zonaDeRiesgo} subtitle={tt.noSePuedeDeshacer2}>
        <ConfirmDeleteButton
          action={eliminarNegocio}
          hiddenFields={{ id: negocio.id }}
          title={`¿Eliminar "${config.name}"?`}
          description={tt.noSePuedeDeshacer}
          confirmLabel={tt.siEliminarNegocio}
          triggerLabel={tt.eliminarNegocio}
        />
      </Card>
    </div>
  );
}

function VolverLink() {
  return (
    <Link
      href="/backoffice/negocios"
      className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-mid hover:text-ink"
    >
      <ArrowLeft className="h-4 w-4" />{tt.volverANegocios}</Link>
  );
}

// T-71: el nombre de la pestaña ("Negocio · Aurela"); la plantilla vive en el layout raíz.
export const metadata = { title: textos.backoffice.titulosPestana.negocio };
