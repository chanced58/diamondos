begin;
select plan(9);
insert into auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
select id, '00000000-0000-0000-0000-000000000000', id::text || '@example.test',
       'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
from unnest(array['03111111-1111-4111-8111-111111111111'::uuid, '03222222-2222-4222-8222-222222222222'::uuid]) as t(id);

select ok(not has_table_privilege('anon', 'public.terms_acceptances', 'SELECT'), 'No anonymous access');
set local role authenticated;
set local request.jwt.claim.sub = '03111111-1111-4111-8111-111111111111';
select lives_ok($$insert into public.terms_acceptances(user_id, version, platform)
  values (auth.uid(), '2027-01-01', 'web')$$, 'Accept on web');
select is((select accepted_at from public.terms_acceptances), now(), 'Server records the time');
select throws_ok($$insert into public.terms_acceptances(user_id, version, platform)
  values (auth.uid(), '2027-01-01', 'mobile')$$, '23505', null, 'Cannot replace a receipt');
select throws_ok($$insert into public.terms_acceptances(user_id, version, platform)
  values (auth.uid(), 'future', 'web')$$, '42501', null, 'Cannot pre-accept later editions');
select throws_ok($$delete from public.terms_acceptances$$, '42501', null, 'Cannot delete a receipt');
select throws_ok($$update public.terms_acceptances set platform = 'mobile'$$, '42501', null, 'Cannot edit a receipt');
select throws_ok($$insert into public.terms_acceptances(user_id, version, platform)
  values ('03222222-2222-4222-8222-222222222222', '2027-01-01', 'web')$$, '42501', null, 'Cannot accept for someone else');
set local request.jwt.claim.sub = '03222222-2222-4222-8222-222222222222';
select is((select count(*) from public.terms_acceptances), 0::bigint, 'Cannot read another receipt');
select * from finish();
rollback;
