-- Bucket público para imágenes del sitio (Supabase Storage, no Postgres bytea).
-- Ejecutar en SQL Editor. Luego en tu PC: npm run upload:assets
-- En Render añade SUPABASE_PUBLIC_ASSETS_URL (lo imprime el script).

insert into storage.buckets (id, name, public)
values ('site-assets', 'site-assets', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "site_assets_public_read" on storage.objects;
create policy "site_assets_public_read"
on storage.objects for select
using (bucket_id = 'site-assets');
