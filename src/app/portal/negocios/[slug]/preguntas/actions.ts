"use server";

/**
 * T-199b: la dueña resuelve una pregunta que el asistente no supo contestar.
 * Con respuesta, se suma a la "Información del negocio" (pasa por Zod, regla 5)
 * para que el asistente la sepa la próxima vez; sin respuesta, solo se marca
 * como resuelta (la contestó a mano y no es un dato fijo).
 *
 * El negocio se busca con el cliente de la dueña (RLS: solo los suyos); la
 * pregunta se marca con service role, filtrando por ESE negocio.
 */

import { revalidatePath } from "next/cache";

import { invalidateBusinessCache } from "@/businesses/business-cache";
import { parseBusinessConfig } from "@/core/config-schema";
import { agregarRespuestaAlConocimiento } from "@/core/engine/preguntas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createUserClient, getUserRole } from "@/lib/supabase/server";
import { textos } from "@/textos";

const tt = textos.portal.preguntas;

export async function resolverPregunta(
  slug: string,
  id: string,
  respuesta?: string,
): Promise<{ ok: true } | { error: string }> {
  const me = await getUserRole();
  if (!me) return { error: tt.noAutorizado };

  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, config").eq("slug", slug).maybeSingle();
  if (!negocio) return { error: tt.noEncontrada };
  const { data: fila } = await supabase
    .from("preguntas_sin_respuesta")
    .select("pregunta")
    .eq("id", id)
    .eq("negocio_id", negocio.id as string)
    .maybeSingle();
  if (!fila) return { error: tt.noEncontrada };

  const texto = respuesta?.trim();
  if (texto) {
    const actual = parseBusinessConfig(negocio.config);
    if (!actual) return { error: tt.noSePudo };
    const config = parseBusinessConfig({
      ...actual,
      ai: { ...(actual.ai ?? { enabled: true }), knowledge: agregarRespuestaAlConocimiento(actual.ai?.knowledge, fila.pregunta as string, texto) },
    });
    if (!config) return { error: tt.noSePudo };
    const { error } = await supabase.from("negocios").update({ config, updated_at: new Date().toISOString() }).eq("slug", slug);
    if (error) return { error: tt.noSePudo };
    invalidateBusinessCache();
  }

  const admin = createAdminClient();
  if (!admin) return { error: tt.noSePudo };
  const { error } = await admin
    .from("preguntas_sin_respuesta")
    .update({ resuelta_at: new Date().toISOString() })
    .eq("id", id)
    .eq("negocio_id", negocio.id as string);
  if (error) return { error: tt.noSePudo };

  revalidatePath(`/portal/negocios/${slug}/preguntas`);
  revalidatePath(`/portal/negocios/${slug}`);
  return { ok: true };
}
