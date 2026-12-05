-- The league setup wizard uploads a league's logo through POST /api/league/logo,
-- which writes to the `league-logos` bucket, but no migration ever created it, so
-- every setup with a logo failed with "Upload failed: Bucket not found".
--
-- Public, like `team-logos` and `site-assets`: `leagues.logo_url` holds the
-- bucket's public URL and shows on the public league page. The route writes with
-- the service role after checking the caller is a league admin, so no insert,
-- update or delete policy is granted to signed-in users. The size and type limits
-- match the route's own checks.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'league-logos',
  'league-logos',
  true,
  5242880, -- 5 MB
  array['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp']
)
on conflict (id) do nothing;
