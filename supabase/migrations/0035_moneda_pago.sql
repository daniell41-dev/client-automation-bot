-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0035: en qué moneda paga el cliente su pedido (T-164).
--
-- Un negocio que acepta varias monedas (T-163: la dueña pone a cada producto
-- su precio en bolívares, dólares o USDT) le pregunta al cliente en cuál va a
-- pagar, antes del resumen. La respuesta se guarda aquí para el resto del
-- pedido: el total, las cuentas que se le mandan y la revisión del
-- comprobante salen en esa moneda.
--
--   moneda_pago: 'VES' | 'USD' | 'USDT' | 'COP', o null (no se preguntó, o se
--   borró al terminar el pedido para que el siguiente vuelva a preguntar).
--
-- El bot escribe con la service role. Un lead que nunca eligió moneda no
-- manda la columna, así que un despliegue anterior a esta migración solo
-- afecta a los negocios con varias monedas.
--
-- Aplicar en el SQL Editor del dashboard de Supabase, después de 0001-0034.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.leads
  add column if not exists moneda_pago text;
