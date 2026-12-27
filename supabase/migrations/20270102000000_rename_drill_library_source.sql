-- The curated drills name the app's earlier name as their source, which the
-- drill page shows ("Source: ..."). Only the seeded drills carry this text.
update public.practice_drills
set source = 'DiamondOS curated library'
where source = 'BaseballCoachesApp curated library';
