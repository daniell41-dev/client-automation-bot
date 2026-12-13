-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0042: el asistente retoma el chat cuando la dueña deja de
-- escribir desde la app WhatsApp Business (T-240).
--
-- Con coexistencia, cada mensaje que la dueña escribe desde la app pausa al
-- asistente en ese chat. Antes la pausa duraba 12 horas desde su último
-- mensaje: si mandaba un "ya te confirmo" y se olvidaba, el cliente quedaba
-- medio día sin respuesta. Ahora la pausa de la app es corta (1 hora por
-- defecto, la elige el negocio en Configuración) y, si el cliente quedó
-- esperando, el asistente le contesta.
--
--   atencion_humana_hasta: fin de la pausa corta. null = la pausa (si hay)
--   es la larga de siempre: 12 horas desde atencion_humana_desde ("Tomar
--   chat" en el portal o el cliente pidió una persona). Un valor anterior a
--   atencion_humana_desde es de una pausa vieja y no cuenta (ver
--   finDeLaPausa en src/core/engine/atencion-humana.ts).
--
-- Es aditiva: una columna nueva que puede ser null, sin tocar datos.
-- El bot escribe con la service role; la dueña la limpia desde el portal con
-- `leads_own_update` (0008), igual que atencion_humana_desde.
--
-- Aplicar en el SQL Editor de Supabase, después de 0001-0041.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.leads
  add column if not exists atencion_humana_hasta timestamptz;
