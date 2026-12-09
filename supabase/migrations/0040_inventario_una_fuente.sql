-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0040: el inventario es la única fuente de las unidades (T-224).
--
-- Antes las unidades vivían en dos lugares: en `negocios.config` (lo que la
-- dueña escribía en el Catálogo) y en `inventario` (lo que descuentan las
-- ventas), y un paso aparte copiaba de uno a otro al guardar. Ese paso pedía
-- todas las claves del negocio en un GET (`in.(…)`): con el catálogo de un
-- mayorista la petición era tan larga que la respuesta se rompía
-- (UND_ERR_HEADERS_OVERFLOW, visto en producción en dic-2026), el error se
-- tragaba y los dos lugares quedaban distintos para siempre.
--
-- Ahora el portal lee y escribe las unidades solo aquí, con dos funciones que
-- reciben las claves en el cuerpo de la llamada (POST): sin límite de tamaño
-- en la dirección y en una sola operación por guardado.
--
-- Además se cierra un hueco: las funciones de 0010/0011 nunca se
-- restringieron, así que la llave pública (anon) podía llamarlas. Las de
-- migraciones posteriores ya seguían esta regla.
--
-- Aplicar en el SQL Editor de Supabase, después de 0001-0039.
-- ═══════════════════════════════════════════════════════════════════════════

-- Las unidades de varias claves: {"clave": stock, …}. Las que no tienen fila
-- no vienen (esa clave no está bajo control de unidades).
create or replace function public.leer_stock(
  p_negocio_id uuid,
  p_claves text[]
) returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(service_id, stock), '{}'::jsonb)
  from public.inventario
  where negocio_id = p_negocio_id and service_id = any(p_claves);
$$;

-- Fija (reemplaza) varias claves en una sola transacción: o se guardan todas
-- o ninguna. p_filas: [{"service_id": "...", "stock": n}, ...] sin repetidas.
create or replace function public.fijar_stock_lote(
  p_negocio_id uuid,
  p_filas jsonb
) returns void
language sql
security definer
set search_path = public
as $$
  insert into public.inventario (negocio_id, service_id, stock, updated_at)
  select p_negocio_id, x.service_id, x.stock, now()
  from jsonb_to_recordset(p_filas) as x(service_id text, stock int)
  on conflict (negocio_id, service_id) do update set
    stock = excluded.stock,
    updated_at = now();
$$;

-- Solo el servidor (service role) toca el inventario.
revoke execute on function public.leer_stock(uuid, text[]) from public, anon, authenticated;
grant execute on function public.leer_stock(uuid, text[]) to service_role;
revoke execute on function public.fijar_stock_lote(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fijar_stock_lote(uuid, jsonb) to service_role;
revoke execute on function public.fijar_stock(uuid, text, int) from public, anon, authenticated;
grant execute on function public.fijar_stock(uuid, text, int) to service_role;
revoke execute on function public.descontar_stock_carrito(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.descontar_stock_carrito(uuid, jsonb) to service_role;
revoke execute on function public.marcar_alerta_stock_bajo(uuid, text) from public, anon, authenticated;
grant execute on function public.marcar_alerta_stock_bajo(uuid, text) to service_role;
