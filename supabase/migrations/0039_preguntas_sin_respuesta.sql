-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0039: preguntas que el asistente no supo responder (T-199b).
--
-- Cuando el asistente no tiene un dato (la tela, las medidas, una rebaja que
-- decide la tienda) declara "consultar_tienda": le dice al cliente que lo
-- consulta y le avisa a la dueña por WhatsApp. Antes la pregunta no quedaba
-- guardada; ahora queda aquí y la dueña la ve en el portal (Preguntas), donde
-- puede escribir la respuesta una vez para que el asistente la sepa siempre.
--
-- Escribe el bot (service role). La dueña lee las de SUS negocios (RLS); marcar
-- como resuelta pasa por una Server Action que comprueba que el negocio es
-- suyo y escribe con service role, igual que el resto del portal.
--
-- Aplicar en el SQL Editor del dashboard de Supabase, después de 0001-0038.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.preguntas_sin_respuesta (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  contacto text not null,
  cliente text,
  pregunta text not null check (char_length(pregunta) between 1 and 500),
  created_at timestamptz not null default now(),
  resuelta_at timestamptz
);

create index if not exists preguntas_negocio_pendientes
  on public.preguntas_sin_respuesta (negocio_id, resuelta_at, created_at desc);

alter table public.preguntas_sin_respuesta enable row level security;

drop policy if exists preguntas_admin on public.preguntas_sin_respuesta;
create policy preguntas_admin on public.preguntas_sin_respuesta
  for all using (public.is_admin());

drop policy if exists preguntas_own on public.preguntas_sin_respuesta;
create policy preguntas_own on public.preguntas_sin_respuesta
  for select using (
    negocio_id in (select id from public.negocios where owner_id = auth.uid())
  );
