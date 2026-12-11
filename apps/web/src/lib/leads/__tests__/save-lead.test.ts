import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { leadInputSchema, parseLeadPlan } from '../lead-input';
import { leadSummaryRows, saveLead } from '../save-lead';

const base = { name: ' Pat Coach ', email: ' Pat@Example.com ', organization: 'Central HS', state: 'tx' };

describe('leadInputSchema', () => {
  it('should trim and normalize a home page lead', () => {
    expect(leadInputSchema.parse(base)).toEqual({ name: 'Pat Coach', email: 'pat@example.com', organization: 'Central HS', state: 'TX' });
  });

  it('should take a plan and message from /contact, dropping a blank message', () => {
    expect(leadInputSchema.parse({ ...base, plan: 'starter', message: '  ' })).toMatchObject({ plan: 'starter', message: undefined });
    expect(leadInputSchema.safeParse({ ...base, plan: 'platinum' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ ...base, message: 'x'.repeat(2001) }).success).toBe(false);
  });

  it('should refuse a missing name, a bad email or a bad state', () => {
    expect(leadInputSchema.safeParse({ ...base, name: '' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ ...base, email: 'nope' }).success).toBe(false);
    expect(leadInputSchema.safeParse({ ...base, state: 'Texas' }).success).toBe(false);
  });
});

describe('parseLeadPlan', () => {
  it('should read a known plan and ignore anything else', () => {
    expect(parseLeadPlan('pro')).toBe('pro');
    expect(parseLeadPlan('enterprise')).toBeUndefined();
    expect(parseLeadPlan(['pro'])).toBeUndefined();
  });
});

describe('saveLead', () => {
  const input = (extra = {}) => leadInputSchema.parse({ ...base, ...extra });

  it('should insert a new lead and notify sales', async () => {
    const { db, calls } = fakeDb({});
    expect(await saveLead(db, input({ plan: 'pro', message: 'Two teams' }))).toEqual({ ok: true, data: { duplicate: false, notify: true } });
    expect(calls[0]).toMatchObject({
      table: 'leads',
      op: 'insert',
      payload: { email: 'pat@example.com', contact_name: 'Pat Coach', plan_interest: 'pro', message: 'Two teams' },
    });
  });

  it('should leave a repeat home page lead alone, without notifying', async () => {
    const { db, calls } = fakeDb({ 'leads.insert': { error: { code: '23505', message: 'duplicate' } } });
    expect(await saveLead(db, input())).toEqual({ ok: true, data: { duplicate: true, notify: false } });
    expect(calls.filter((c) => c.op === 'update')).toHaveLength(0);
  });

  it('should update a repeat contact-page lead and notify again', async () => {
    const { db, calls } = fakeDb({ 'leads.insert': { error: { code: '23505', message: 'duplicate' } } });
    expect(await saveLead(db, input({ plan: 'starter' }))).toEqual({ ok: true, data: { duplicate: true, notify: true } });
    const update = calls.find((c) => c.op === 'update');
    expect(update).toMatchObject({ filters: { email: 'pat@example.com' }, payload: { plan_interest: 'starter' } });
    expect((update?.payload as { updated_at: string }).updated_at).toEqual(expect.any(String));
  });

  it('should report a failed write', async () => {
    const { db } = fakeDb({ 'leads.insert': { error: { code: '500', message: 'boom' } } });
    expect(await saveLead(db, input())).toMatchObject({ ok: false });
  });
});

describe('leadSummaryRows', () => {
  it('should list the plan and message only when given', () => {
    const at = new Date('2026-12-11T12:00:00Z');
    expect(leadSummaryRows(input(), at).map(([label]) => label)).toEqual(['Name', 'Email', 'Organization', 'State', 'Submitted']);
    expect(leadSummaryRows(input({ plan: 'league', message: 'Hi' }), at)).toContainEqual(['Plan', 'League or organization']);
  });

  function input(extra = {}) {
    return leadInputSchema.parse({ ...base, ...extra });
  }
});
