-- The public home page's default colors are now InningLink navy, red and gold.
-- Only values still at the old defaults change; a color an admin chose stays.
-- Keep in step with DEFAULT_SITE_COLORS (apps/web/src/lib/site-settings-colors.ts).

alter table public.site_settings
  alter column primary_color set default '#14283d',
  alter column secondary_color set default '#c52b3e',
  alter column accent_color set default '#fff6d8';

update public.site_settings
set primary_color = case when lower(primary_color) = '#1e3a8a' then '#14283d' else primary_color end,
    secondary_color = case when lower(secondary_color) = '#1d4ed8' then '#c52b3e' else secondary_color end,
    accent_color = case when lower(accent_color) = '#eff6ff' then '#fff6d8' else accent_color end
where lower(primary_color) = '#1e3a8a'
   or lower(secondary_color) = '#1d4ed8'
   or lower(accent_color) = '#eff6ff';
