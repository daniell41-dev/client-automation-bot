-- ═══════════════════════════════════════════════════════════════════════════
-- Migración 0038: fotos de los productos del catálogo (T-203, parte 2).
--
-- En el chat real las clientas eligen por foto ("talla 12 de esta"). La dueña
-- sube la foto de cada producto desde el Catálogo y el asistente la manda
-- cuando habla de ese producto.
--
-- Bucket PÚBLICO, igual que `catalogos` (0031) y `pagos-qr` (0022): WhatsApp
-- descarga la imagen desde el link, sin credenciales. La escritura no es
-- pública: sube el navegador con un permiso firmado por el servidor para UNA
-- ruta de ese negocio, así que no hace falta ninguna política de insert.
--
-- Tope de 1 MB y solo imágenes: el portal la reduce antes de subirla (lado
-- mayor 1080 px, JPEG ~150 KB), así 150 productos ocupan ~25 MB. Las fotos no
-- van en la base: en el config del producto queda solo el link.
--
-- Aplicar en el SQL Editor del dashboard de Supabase, después de 0001-0037.
-- ═══════════════════════════════════════════════════════════════════════════

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('productos', 'productos', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
