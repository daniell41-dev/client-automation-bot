-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0034: el catálogo en PDF puede pesar hasta 30 MB (T-158).
--
-- El catálogo de un mayorista con fotos de 116 productos pesa 24 MB y el
-- tope era 10 MB (migración 0031). Desde T-158 el PDF ya no pasa por el
-- servidor: el navegador lo sube directo a este bucket con un permiso
-- firmado, así que el único tope es este (y el que revisa el portal antes de
-- subir, `MAX_CATALOGO_PDF_BYTES` en src/lib/archivo-subida.ts).
--
-- De 10 MB para arriba el portal deja subir pero avisa: a cada cliente le
-- tarda en descargar por datos móviles.
--
-- Aplicar en el SQL Editor del dashboard de Supabase, después de 0001-0033.
-- Si el proyecto tiene un límite global de subida menor (Storage → Settings),
-- también tiene que ser de al menos 30 MB (en el plan gratis es 50 MB).
-- ═══════════════════════════════════════════════════════════════════════════

update storage.buckets
set file_size_limit = 31457280 -- 30 MB
where id = 'catalogos';
