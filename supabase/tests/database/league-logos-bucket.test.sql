BEGIN;
SELECT plan(4);

-- POST /api/league/logo uploads to this bucket and stores its public URL.
SELECT ok(
  EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'league-logos'),
  'the league-logos bucket exists'
);

SELECT is(
  (SELECT public FROM storage.buckets WHERE id = 'league-logos'),
  true,
  'league logos are public, since leagues.logo_url holds the public URL'
);

SELECT is(
  (SELECT file_size_limit FROM storage.buckets WHERE id = 'league-logos'),
  5242880::bigint,
  'league logos are limited to 5 MB, as the route checks'
);

SELECT is(
  (SELECT allowed_mime_types FROM storage.buckets WHERE id = 'league-logos'),
  ARRAY['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'],
  'league logos accept the image types the route accepts'
);

SELECT * FROM finish();
ROLLBACK;
