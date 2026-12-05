-- Game-by-game scores files (Home Team Online) are a fourth import category.
-- Its own migration: a new enum value can't be used in the transaction that
-- adds it.
alter type public.import_category add value if not exists 'game_scores';
