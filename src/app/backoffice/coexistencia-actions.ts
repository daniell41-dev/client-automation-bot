"use server";

/**
 * T-234: termina, del lado del servidor, la conexión de un número con
 * coexistencia que empezó la ventana de Meta (Embedded Signup) en el detalle
 * del negocio. La lógica con Meta vive en `core/channels/whatsapp/coexistencia.ts`;
 * acá solo se verifica el rol, se leen las credenciales y se guarda el
 * `phone_number_id` en el negocio.
 *
 * Por qué una action aparte de `actions.ts`: recibe datos que no vienen de un
 * formulario (el código y la cuenta que devuelve Meta) y nunca redirige —
 * el componente muestra el resultado y los avisos en la misma pantalla.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getUserRole, createUserClient } from "@/lib/supabase/server";
import { invalidateBusinessCache } from "@/businesses/business-cache";
import { ErrorCoexistencia, conectarCoexistencia } from "@/core/channels/whatsapp/coexistencia";
import { formato, textos } from "@/textos";

const tt = textos.backoffice.coexistencia;

// Los ids de Meta son numéricos; el código es opaco pero nunca trae espacios.
// Validar antes de armar URLs evita que un valor raro termine en otra ruta de la Graph API.
const datosSchema = z.object({
  negocioId: z.string().uuid(),
  codigo: z.string().min(10).max(2000).regex(/^\S+$/),
  wabaId: z.string().regex(/^\d{5,25}$/),
  phoneNumberId: z.string().regex(/^\d{5,25}$/).optional(),
});

export type ResultadoConexion =
  | { ok: string; avisos: string[]; phoneNumberId: string }
  | { error: string };

export async function conectarWhatsappCoexistencia(datos: {
  negocioId: string;
  codigo: string;
  wabaId: string;
  phoneNumberId?: string;
}): Promise<ResultadoConexion> {
  const me = await getUserRole();
  if (!me || me.role !== "admin") return { error: tt.noAutorizado };

  const parsed = datosSchema.safeParse(datos);
  if (!parsed.success) return { error: tt.datosInvalidos };
  const { negocioId, codigo, wabaId, phoneNumberId } = parsed.data;

  // El secreto es el mismo de la app que firma el webhook: es UNA sola app de Meta.
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appId || !appSecret) return { error: tt.faltaConfig };

  const supabase = await createUserClient();
  const { data: negocio } = await supabase.from("negocios").select("id, slug").eq("id", negocioId).maybeSingle();
  if (!negocio) return { error: tt.negocioNoEncontrado };

  let resultado;
  try {
    resultado = await conectarCoexistencia(
      { codigo, wabaId, phoneNumberId },
      {
        appId,
        appSecret,
        version: process.env.META_GRAPH_VERSION || undefined,
        tokenDelAsistente: process.env.WHATSAPP_ACCESS_TOKEN || undefined,
      },
    );
  } catch (err) {
    if (err instanceof ErrorCoexistencia) {
      const plantilla = { canje: tt.pasoCanje, numero: tt.pasoNumero, suscripcion: tt.pasoSuscripcion }[err.paso];
      console.error(`[Coexistencia] ${negocio.slug}: falló el paso "${err.paso}" (WABA ${wabaId}): ${err.message}`);
      return { error: formato(plantilla, { detalle: err.message }) };
    }
    console.error(`[Coexistencia] ${negocio.slug}: error inesperado (WABA ${wabaId}):`, err);
    return { error: formato(tt.errorInesperado, { detalle: err instanceof Error ? err.message : String(err) }) };
  }

  // Queda en el registro para soporte: Meta pide el request_id del historial
  // si no llega, y la WABA sirve para ubicar la cuenta en el Business Manager.
  console.log(
    `[Coexistencia] ${negocio.slug}: conectado WABA ${wabaId}, número ${resultado.phoneNumberId}` +
      ` (en la app: ${resultado.enLaApp ?? "?"}, historial request_id: ${resultado.historialRequestId ?? "-"})`,
  );

  const numero = resultado.numeroVisible ?? resultado.phoneNumberId;
  const { error } = await supabase
    .from("negocios")
    .update({ whatsapp_phone_number_id: resultado.phoneNumberId, updated_at: new Date().toISOString() })
    .eq("id", negocioId);
  if (error) {
    return {
      error: error.code === "23505" ? tt.numeroEnOtroNegocio : formato(tt.noSePudoGuardar, { numero: resultado.phoneNumberId, message: error.message }),
    };
  }

  invalidateBusinessCache();
  revalidatePath(`/backoffice/negocios/${negocioId}`);
  revalidatePath("/backoffice/negocios");
  return { ok: formato(tt.conectado, { numero }), avisos: resultado.avisos, phoneNumberId: resultado.phoneNumberId };
}
