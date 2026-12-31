-- The fourth paid tier, between Pro and enterprise. Alone in its own migration:
-- a new enum value can't be used in the transaction that adds it.
alter type public.subscription_tier add value if not exists 'all_star' before 'enterprise';
