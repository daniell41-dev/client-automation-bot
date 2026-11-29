-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0036: el slug de rubros y negocios tiene que ser válido (T-169).
--
-- El back office ya valida el slug con Zod al crear y editar, pero la base
-- no lo exigía: un rubro editado a mano en Supabase quedó con el slug
-- "Tienda de productos venezolanos" dentro de su plantilla. El sistema lo
-- rechazaba cada vez que lo leía y llenaba los registros de avisos, que
-- tapaban los errores de verdad.
--
-- Misma regla que `SLUG_RE` en src/core/config-schema.ts: minúsculas,
-- números y guiones (kebab-case).
--
-- `not valid`: solo se revisan las filas nuevas o editadas, así la migración
-- no falla si queda alguna vieja mal escrita. Para revisar las existentes:
--   alter table public.rubros validate constraint rubros_template_slug_valido;
--
-- Aplicar en el SQL Editor del dashboard de Supabase, después de 0001-0035.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.rubros
  add constraint rubros_template_slug_valido
  check (template->>'slug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$') not valid;

alter table public.negocios
  add constraint negocios_slug_valido
  check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and config->>'slug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$') not valid;
