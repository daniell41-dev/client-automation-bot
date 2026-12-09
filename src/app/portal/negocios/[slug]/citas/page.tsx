/**
 * Portal · Citas y reservas: servicios reservables, horarios de atención y
 * próximas reservas, con preview del flujo de reserva.
 */

import { notFound } from "next/navigation";
import { createUserClient } from "@/lib/supabase/server";
import { parseBusinessConfig } from "@/core/config-schema";
import { CitasEditor } from "./citas-editor";
import { buildSieteFilas } from "./horarios-form";
import { splitReservas, type Reserva } from "./reservas";
import { textos } from "@/textos";

export const dynamic = "force-dynamic";

export default async function CitasPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createUserClient();

  const { data: negocio } = await supabase
    .from("negocios")
    .select("config, updated_at")
    .eq("slug", slug)
    .maybeSingle();
  if (!negocio) notFound();
  const config = parseBusinessConfig(negocio.config);
  if (!config) notFound();

  // T-20: "vigentes" = todavía confirmadas y sin cerrar (el cierre automático
  // ya sacó de acá a las que se cumplieron). Se ordena por la fecha REAL de
  // la cita (antes era por `updated_at`, que no dice nada de cuándo es);
  // `nullsFirst: false` manda al final las que nunca resolvieron una fecha
  // exacta (negocio sin IA, o fecha ambigua).
  const { data: leads } = await supabase
    .from("leads")
    .select("id, name, service_id, tentative_date, appointment_at")
    .eq("business_slug", slug)
    .eq("stage", "datos_completos")
    .order("appointment_at", { ascending: true, nullsFirst: false })
    .limit(30);

  const reservas: Reserva[] = (leads ?? []).map((l) => ({
    id: l.id,
    nombre: l.name ?? textos.portal.citas.clientePorDefecto,
    servicio:
      config.services.find((s) => s.id === l.service_id)?.name ?? textos.portal.citas.servicioPorDefecto,
    fecha: l.appointment_at ?? l.tentative_date ?? "—",
    appointmentAt: l.appointment_at,
  }));
  const { proximas, pasadas } = splitReservas(reservas, new Date());

  return (
    <CitasEditor
      // T-225: con qué versión del negocio se abrió (para no pisar cambios de otra pantalla).
      version={String(negocio.updated_at ?? "")}
      slug={slug}
      initialServices={config.services}
      initialHorarios={buildSieteFilas(config.horarios)}
      initialPedidos={
        config.pedidos ?? {
          enabled: false,
          pregunta: "¿Va a recoger su pedido o prefiere comer en el local?",
          opciones: ["Retirar en el local", "Comer en el local"],
        }
      }
      proximas={proximas}
      pasadas={pasadas}
      botName={config.personas?.whatsapp?.name ?? textos.portal.asistentePorDefecto}
      botActivo={config.botActivo !== false}
    />
  );
}

// T-71: el nombre de la pestaña ("Citas · Aurela"); la plantilla vive en el layout raíz.
export const metadata = { title: textos.portal.titulosPestana.citas };
