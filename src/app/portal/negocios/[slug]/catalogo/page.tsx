/**
 * Portal · Catálogo/Menú: editor de ítems con preview de WhatsApp en vivo.
 */

import { notFound } from "next/navigation";
import { createUserClient } from "@/lib/supabase/server";
import { parseBusinessConfig } from "@/core/config-schema";
import { CatalogoEditor } from "./catalogo-editor";
import { textos } from "@/textos";
import { monedasExtraDe } from "@/core/moneda";
import { aplicarTasa, usaTasa } from "@/core/catalogo/tasa";
import { clavesDelCatalogo, conUnidades } from "@/core/catalogo/stock-opcion";
import { registrarFallaInventario } from "@/core/storage/salud-inventario";
import { createInventoryRepository } from "@/core/storage/factory";

export const dynamic = "force-dynamic";

export default async function CatalogoPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createUserClient();

  const { data: negocio } = await supabase
    .from("negocios")
    .select("id, config, updated_at, rubros(nombre)")
    .eq("slug", slug)
    .maybeSingle();
  if (!negocio) notFound();
  const config = parseBusinessConfig(negocio.config);
  if (!config) notFound();

  // T-224: las unidades se leen SOLO de `inventario` (la única fuente) y se
  // muestran en los mismos campos que se editan. Si no se pueden leer, el
  // editor lo dice y no deja cambiarlas: mostrar un número que no es el real
  // invitaría a "corregirlo" mal.
  const claves = clavesDelCatalogo(config.services);
  let unidades: Record<string, number> = {};
  let unidadesNoLeidas = false;
  if (negocio.id && claves.length) {
    try {
      unidades = await createInventoryRepository().getStock(negocio.id as string, claves);
    } catch (err) {
      registrarFallaInventario("leer las unidades del Catálogo", err);
      unidadesNoLeidas = true;
    }
  }

  const rubro =
    (negocio.rubros as unknown as { nombre: string } | null)?.nombre ?? "";

  return (
    <CatalogoEditor
      // T-225: con qué versión del negocio se abrió (para no pisar cambios de otra pantalla).
      version={String(negocio.updated_at ?? "")}
      // T-146: tras eliminar o deshacer en el servidor, el editor arranca de
      // nuevo con el catálogo guardado (su estado local no se actualiza solo).
      key={String(negocio.updated_at)}
      slug={slug}
      rubro={rubro}
      catalogo={config.catalogo}
      // T-177: con la tasa del día, el precio principal ya calculado.
      initialServices={conUnidades(aplicarTasa(config), unidades).services}
      unidadesNoLeidas={unidadesNoLeidas}
      currency={config.currency}
      monedasExtra={monedasExtraDe(config.currency, config.monedasExtra)}
      tasaDolar={usaTasa(config) ? config.tasaDolar : undefined}
      locale={config.locale ?? "es-CO"}
      botName={config.personas?.whatsapp?.name ?? textos.portal.asistentePorDefecto}
      botActivo={config.botActivo !== false}
      ultimaEliminacion={
        config.respaldoCatalogo?.motivo === "eliminacion"
          ? {
              fecha: config.respaldoCatalogo.fecha,
              cantidad: config.respaldoCatalogo.services.length - config.services.length,
            }
          : null
      }
    />
  );
}

// T-71: el nombre de la pestaña ("Catálogo · Aurela"); la plantilla vive en el layout raíz.
export const metadata = { title: textos.portal.titulosPestana.catalogo };
