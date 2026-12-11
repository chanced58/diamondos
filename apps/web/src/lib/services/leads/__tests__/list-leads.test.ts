import { fakeDb } from '../../__tests__/fake-db';
import { listLeads } from '../list-leads';

const lead = {
  id: 'l1',
  email: 'pat@example.com',
  contact_name: 'Pat',
  organization: 'Central HS',
  state: 'TX',
  plan_interest: 'starter',
  message: 'Two teams',
  created_at: '2026-12-10T00:00:00Z',
  updated_at: '2026-12-11T00:00:00Z',
};

beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));

describe('listLeads', () => {
  it('should refuse anyone but a platform admin', async () => {
    const { db, calls } = fakeDb({ 'user_profiles.select': { data: { is_platform_admin: false } } });
    expect(await listLeads(db, 'u1')).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((c) => c.table === 'leads')).toBe(false);
  });

  it('should list leads newest first, filtered by plan when asked', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'leads.select': { data: [lead, { ...lead, id: 'l2', plan_interest: null, message: null }] },
    });
    const result = await listLeads(db, 'admin', { plan: 'starter' });
    expect(result).toMatchObject({ ok: true, data: [{ id: 'l1', name: 'Pat', planInterest: 'starter' }, { id: 'l2', planInterest: null }] });
    expect(calls.find((c) => c.table === 'leads')).toMatchObject({ filters: { plan_interest: 'starter' }, orders: ['updated_at', 'id'] });
  });

  it('should hide database detail when the read fails', async () => {
    const { db } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'leads.select': { error: { message: 'boom' } },
    });
    expect(await listLeads(db, 'admin')).toEqual({ ok: false, code: 'failed', error: 'Something went wrong. Please try again.' });
  });
});
