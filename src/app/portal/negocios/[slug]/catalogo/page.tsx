/**
 * Portal · Catálogo/Menú: editor de ítems con preview de WhatsApp en vivo.
 */

import { notFound } from "next/navigation";
import { createUserClient } from "@/lib/supabase/server";
import { parseBusinessConfig } from "@/core/config-schema";
import { CatalogoEditor } from "./catalogo-editor";
import { textos } from "@/textos";
import { monedasExtraDe } from "@/core/moneda";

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
    .select("config, rubros(nombre)")
    .eq("slug", slug)
    .maybeSingle();
  if (!negocio) notFound();
  const config = parseBusinessConfig(negocio.config);
  if (!config) notFound();

  const rubro =
    (negocio.rubros as unknown as { nombre: string } | null)?.nombre ?? "";

  return (
    <CatalogoEditor
      slug={slug}
      rubro={rubro}
      catalogo={config.catalogo}
      initialServices={config.services}
      currency={config.currency}
      monedasExtra={monedasExtraDe(config.currency, config.monedasExtra)}
      locale={config.locale ?? "es-CO"}
      botName={config.personas?.whatsapp?.name ?? textos.portal.asistentePorDefecto}
      botActivo={config.botActivo !== false}
    />
  );
}

// T-71: el nombre de la pestaña ("Catálogo · Aurela"); la plantilla vive en el layout raíz.
export const metadata = { title: textos.portal.titulosPestana.catalogo };
