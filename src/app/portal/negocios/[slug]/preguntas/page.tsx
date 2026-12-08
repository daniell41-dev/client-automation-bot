/**
 * Portal · Preguntas (T-199b): lo que el asistente no supo responder.
 * Requiere la migración 0039 (`preguntas_sin_respuesta`, policy `preguntas_own`).
 */

import { notFound } from "next/navigation";

import { Card, EmptyState } from "@/components/ui";
import { createUserClient } from "@/lib/supabase/server";
import { textos } from "@/textos";
import { ListaPreguntas, type Pregunta } from "./lista";

export const dynamic = "force-dynamic";

const tt = textos.portal.preguntas;

export default async function PreguntasPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id").eq("slug", slug).maybeSingle();
  if (!negocio) notFound();

  // Sin la migración 0039 la consulta falla: la página se ve vacía, no rota.
  const { data } = await supabase
    .from("preguntas_sin_respuesta")
    .select("id, contacto, cliente, pregunta, created_at, resuelta_at")
    .eq("negocio_id", negocio.id as string)
    .order("created_at", { ascending: false })
    .limit(100);
  const filas = (data ?? []) as Pregunta[];
  const pendientes = filas.filter((p) => !p.resuelta_at);
  const resueltas = filas.filter((p) => p.resuelta_at).slice(0, 10);

  return (
    <div className="space-y-6">
      <Card title={tt.pendientes} subtitle={tt.ayuda}>
        {pendientes.length === 0 ? <EmptyState title={tt.vacio} /> : <ListaPreguntas slug={slug} preguntas={pendientes} />}
      </Card>
      {resueltas.length > 0 && (
        <Card title={tt.resueltas}>
          <ul className="divide-y divide-line">
            {resueltas.map((p) => (
              <li key={p.id} className="py-2 text-sm text-ink-mid">
                «{p.pregunta}»
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
