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

  it('should list leads newest first with their follow-ups', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'leads.select': { data: [lead, { ...lead, id: 'l2', plan_interest: null, message: null }] },
      'lead_inquiries.select': {
        data: [
          { id: 'i2', lead_id: 'l1', contact_name: 'Someone Else', organization: 'Other HS', state: 'OK', plan_interest: 'pro', message: 'Hi', created_at: '2026-12-11T00:00:00Z' },
          { id: 'i1', lead_id: 'l1', contact_name: 'Pat', organization: 'Central HS', state: 'TX', plan_interest: 'bogus', message: null, created_at: '2026-12-10T12:00:00Z' },
        ],
      },
    });
    const result = await listLeads(db, 'admin');
    expect(result).toMatchObject({
      ok: true,
      data: [
        { id: 'l1', name: 'Pat', planInterest: 'starter', followUpCount: 2, followUps: [{ id: 'i2', name: 'Someone Else', planInterest: 'pro' }, { id: 'i1', planInterest: null }] },
        { id: 'l2', planInterest: null, followUpCount: 0, followUps: [] },
      ],
    });
    expect(calls.find((c) => c.table === 'leads')).toMatchObject({ orders: ['updated_at', 'id'] });
    expect(calls.find((c) => c.table === 'lead_inquiries')).toMatchObject({ filters: { lead_id: ['l1', 'l2'] } });
  });

  it('should match a plan on the lead or any of its follow-ups', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'lead_inquiries.select': [{ data: [{ lead_id: 'l9' }, { lead_id: 'l9' }] }, { data: [] }],
      'leads.select': { data: [lead] },
    });
    expect(await listLeads(db, 'admin', { plan: 'starter' })).toMatchObject({ ok: true, data: [{ id: 'l1' }] });
    expect(calls.find((c) => c.table === 'leads')).toMatchObject({ filters: { or: 'plan_interest.eq.starter,id.in.(l9)' } });
  });

  it('should filter on the lead alone when no follow-up names the plan', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'lead_inquiries.select': { data: [] },
      'leads.select': { data: [] },
    });
    expect(await listLeads(db, 'admin', { plan: 'pro' })).toEqual({ ok: true, data: [] });
    expect(calls.find((c) => c.table === 'leads')).toMatchObject({ filters: { plan_interest: 'pro' } });
  });

  it('should hide database detail when the read fails', async () => {
    const { db } = fakeDb({
      'user_profiles.select': { data: { is_platform_admin: true } },
      'leads.select': { error: { message: 'boom' } },
    });
    expect(await listLeads(db, 'admin')).toEqual({ ok: false, code: 'failed', error: 'Something went wrong. Please try again.' });
  });
});
