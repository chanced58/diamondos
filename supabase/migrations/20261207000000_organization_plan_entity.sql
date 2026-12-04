-- Organizations can hold a subscription plan (see 20261207000001). The new
-- enum value is added on its own, since a value can't be used in the
-- transaction that adds it.
alter type public.billable_entity_type add value if not exists 'organization';
