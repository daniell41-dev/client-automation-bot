-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0041: registro de cada turno del asistente (T-237).
--
-- Lo que pasaba en los chats reales (si respondió la IA o el motor guiado,
-- qué acciones propuso, si el filtro frenó un precio inventado, cuánto gastó
-- y cuánto tardó) solo quedaba en los logs del servidor, que se pierden con
-- cada reinicio. Esta tabla lo guarda para revisarlo desde el back office y
-- sacar de ahí los casos nuevos del examen (docs/23 §6).
--
-- Son datos personales de los clientes de los negocios: solo el admin los ve
-- (RLS) y se borran a los 30 días. El borrado lo hace el bot al escribir
-- (`SupabaseTurnoRepository`), así no depende de pg_cron ni de otro cron.
--
-- Aplicar en el SQL Editor de Supabase, después de 0001-0040.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.turnos_ia (
  id uuid primary key default gen_random_uuid(),
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  contacto text not null,
  canal text not null,
  created_at timestamptz not null default now(),
  mensaje text not null default '' check (char_length(mensaje) <= 1000),
  respuesta text not null default '' check (char_length(respuesta) <= 2000),
  -- "agente": la IA decidió el turno. "guiado": el motor sin IA (a propósito o por falla).
  modo text not null check (modo in ('agente', 'guiado')),
  -- Solo cuando el negocio tiene el modo agente y este turno no lo pudo usar.
  motivo_fallback text,
  modelo text,
  -- Los tipos de acción que propuso la IA, antes de que el motor los valide.
  acciones text[] not null default '{}',
  -- Motivos del filtro de respuesta cuando descartó el texto de la IA.
  bloqueos text[] not null default '{}',
  -- El texto que llegó al cliente no es el que escribió la IA.
  reemplazada boolean not null default false,
  llamadas int not null default 0,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  ms int not null default 0
);

-- El back office lista lo último de un negocio, y el borrado busca por fecha.
create index if not exists turnos_ia_negocio_fecha on public.turnos_ia (negocio_id, created_at desc);
create index if not exists turnos_ia_fecha on public.turnos_ia (created_at);

alter table public.turnos_ia enable row level security;

-- Escribe el bot con la service role (no pasa por RLS). Por la web, solo el admin.
drop policy if exists turnos_ia_admin on public.turnos_ia;
create policy turnos_ia_admin on public.turnos_ia
  for select using (public.is_admin());
