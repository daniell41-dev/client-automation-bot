-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0037: datos que el negocio pide después de aprobar el pago (T-154).
--
-- Caso real: una cuenta de streaming. Con el pago aprobado, el asistente le
-- pide al cliente el nombre de su perfil y un código de 4 dígitos (las
-- preguntas las define la dueña en Configuración) y se los pasa a ella.
-- Aquí se guarda en qué pregunta va y lo que contestó:
--
--   datos_post_pago: { "pedido": 12, "desde": "<ISO>", "respuestas": ["Carla", "4821"] }
--
-- El adaptador solo manda la columna si el lead la tiene: un despliegue
-- anterior a esta migración no afecta a los negocios que no piden datos.
--
-- Aplicar en el SQL Editor del dashboard de Supabase, después de 0001-0036.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.leads
  add column if not exists datos_post_pago jsonb;
