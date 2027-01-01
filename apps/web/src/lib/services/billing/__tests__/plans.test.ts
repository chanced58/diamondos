import { setPlan } from '../plans';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { ACTOR, ORG_ID, orgDb } from '../../organizations/__tests__/helpers';

const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444';

function profiles(isPlatformAdmin = true) {
  return (call: FakeCall): FakeResult => (call.filters.id === ACTOR ? { data: { is_platform_admin: isPlatformAdmin } } : {});
}

const input = { entityType: 'organization', entityId: ORG_ID, tier: 'pro', status: 'active' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('setPlan', () => {
  it('refuses a non-platform-admin without writing', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles(false) });

    const result = await setPlan(db, ACTOR, input);

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses invalid input', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });

    const result = await setPlan(db, ACTOR, { ...input, tier: 'platinum' });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('writes the plan through set_subscription_plan', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValueOnce({ data: SUBSCRIPTION_ID, error: null });

    const result = await setPlan(db, ACTOR, input);

    expect(result).toEqual({ ok: true, data: { subscriptionId: SUBSCRIPTION_ID } });
    expect(rpc).toHaveBeenCalledWith('set_manual_subscription_plan', {
      p_entity_type: 'organization',
      p_entity_id: ORG_ID,
      p_tier: 'pro',
      p_status: 'active',
      p_details: {},
      p_subscription_id: null,
      p_create_only: false,
    });
  });

  it('sends the Player Pro add-on and grace days as plan details', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValueOnce({ data: SUBSCRIPTION_ID, error: null });

    await setPlan(db, ACTOR, { ...input, details: { includesPlayerPro: true, playerProGraceDays: 45 } });

    expect(rpc).toHaveBeenCalledWith(
      'set_manual_subscription_plan',
      expect.objectContaining({ p_details: { includes_player_pro: true, player_pro_grace_days: 45 } }),
    );
  });

  it('asks the database to refuse an existing open plan when creating', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValueOnce({ data: SUBSCRIPTION_ID, error: null });

    await setPlan(db, ACTOR, { ...input, createOnly: true });

    expect(rpc).toHaveBeenCalledWith('set_manual_subscription_plan', expect.objectContaining({ p_create_only: true }));
  });

  it('sends only the billing details given, null included', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValueOnce({ data: SUBSCRIPTION_ID, error: null });

    await setPlan(db, ACTOR, { ...input, subscriptionId: SUBSCRIPTION_ID, details: { monthlyPriceCents: 1500, notes: null } });

    expect(rpc).toHaveBeenCalledWith(
      'set_manual_subscription_plan',
      expect.objectContaining({ p_details: { monthly_price_cents: 1500, notes: null }, p_subscription_id: SUBSCRIPTION_ID }),
    );
  });

  it.each([
    [{ hint: 'organization_plan_required' }, 'conflict', 'Put the organization on a paid plan before giving this league a higher plan.'],
    [{ hint: 'leagues_have_paid_plans', details: 'A League, B League' }, 'conflict', 'Drop these leagues to Free first: A League, B League.'],
    [{ hint: 'plan_entity_not_found' }, 'not_found', 'Not found.'],
    [{ hint: 'plan_subscription_mismatch' }, 'invalid', 'That subscription belongs to something else.'],
    [{ code: '23505' }, 'conflict', 'This already has an open plan. Edit that one instead.'],
    [{ hint: 'plan_already_open' }, 'conflict', 'This already has an open plan. Edit that one instead.'],
    [{ code: '40001' }, 'conflict', 'Someone else changed this at the same time. Try again.'],
    [{ message: 'boom' }, 'failed', 'Something went wrong. Please try again.'],
  ])('maps database error %j to %s', async (error, code, message) => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValueOnce({ data: null, error });

    const result = await setPlan(db, ACTOR, input);

    expect(result).toEqual({ ok: false, code, error: message });
  });
});
