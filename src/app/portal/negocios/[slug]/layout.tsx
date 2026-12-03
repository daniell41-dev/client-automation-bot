/**
 * Layout del panel de UN negocio: monta el shell (sidebar + topbar + tab bar)
 * con el negocio activo y la lista para el switcher. RLS garantiza que solo
 * el dueño (o admin) resuelve el negocio.
 */

import { notFound } from "next/navigation";
import { createUserClient, getUserRole } from "@/lib/supabase/server";
import { parseBusinessConfig } from "@/core/config-schema";
import { modoDelItem } from "@/core/engine/modo-item";
import { PortalShell, type ShellNegocio } from "@/components/portal-shell";
import { toggleBotActivo } from "@/app/portal/actions";
import { signOut } from "@/app/login/actions";
import { textos } from "@/textos";
import { consultarTopeIa } from "@/core/ia/tope";
import { createAiUsageRepository } from "@/core/storage/factory";
import { planDe } from "@/core/planes";

export default async function NegocioLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const me = await getUserRole();
  const supabase = await createUserClient();

  const { data: negocios } = await supabase
    .from("negocios")
    .select("id, slug, plan, config, rubros(nombre)")
    .order("updated_at", { ascending: false });

  const shellNegocios: ShellNegocio[] = (negocios ?? []).map((n) => {
    const config = parseBusinessConfig(n.config);
    return {
      slug: n.slug,
      nombre: config?.name ?? n.slug,
      rubro:
        (n.rubros as unknown as { nombre: string } | null)?.nombre ?? textos.comun.negocio,
      catalogo: config?.catalogo,
      botActivo: config?.botActivo !== false,
      vendePedidos: config?.services.some((s) => modoDelItem(s, config.catalogo) === "pedido") ?? false,
      catalogoVacio: config ? config.services.length === 0 : false,
    };
  });

  const activo = shellNegocios.find((n) => n.slug === slug);
  if (!activo) notFound();

  // T-147: solo del negocio abierto (una consulta). La fila ya pasó por RLS
  // arriba, así que es de esta dueña; el consumo se lee con la llave de
  // servicio porque `uso_ia` no tiene políticas de lectura.
  const fila = (negocios ?? []).find((n) => n.slug === slug);
  if (fila?.id) {
    activo.topeIa = await consultarTopeIa(createAiUsageRepository(), fila.id as string, planDe(fila.plan), new Date());
  }

  return (
    <PortalShell
      negocio={activo}
      negocios={shellNegocios}
      userEmail={me!.email}
      toggleBotAction={toggleBotActivo}
      signOutAction={signOut}
    >
      {children}
    </PortalShell>
  );
}
