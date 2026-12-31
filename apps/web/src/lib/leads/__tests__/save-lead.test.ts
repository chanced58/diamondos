import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { LEAD_PLAN_LABELS, leadInputSchema, parseLeadPlan } from '../lead-input';
import { leadSummaryRows, saveLead } from '../save-lead';

const base = { name: ' Pat Coach ', email: ' Pat@Example.com ', organization: 'Central HS', state: 'tx' };

describe('leadInputSchema', () => {
  it('should trim and normalize a home page lead', () => {
    expect(leadInputSchema.parse(base)).toEqual({ name: 'Pat Coach', email: 'pat@example.com', organization: 'Central HS', state: 'TX' });
  });

  it('should take a plan and message from /contact, dropping a blank message', () => {
    expect(leadInputSchema.parse({ ...base, plan: 'starter', message: '  ' })).toMatchObject({ plan: 'starter', message: undefined });
    expect(leadInputSchema.parse({ ...base, plan: 'all_star' })).toMatchObject({ plan: 'all_star' });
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

  it.each([
    ['league_starter', 'League Starter'],
    ['league_pro', 'League Pro'],
    ['league_all_star', 'League All-Star'],
    // Stored leads use it.
    ['league', 'League or organization'],
  ] as const)('should read %s, shown as %s', (plan, label) => {
    expect(parseLeadPlan(plan)).toBe(plan);
    expect(LEAD_PLAN_LABELS[plan]).toBe(label);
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

  it('should store a repeat contact-page submission as a follow-up, leaving the lead details alone', async () => {
    const { db, calls } = fakeDb({
      'leads.insert': { error: { code: '23505', message: 'duplicate' } },
      'leads.select': { data: { id: 'lead-1' } },
    });
    expect(await saveLead(db, input({ plan: 'starter', message: 'More teams now' }))).toEqual({ ok: true, data: { duplicate: true, notify: true } });
    expect(calls.find((c) => c.table === 'lead_inquiries')).toMatchObject({
      op: 'insert',
      payload: { lead_id: 'lead-1', contact_name: 'Pat Coach', organization: 'Central HS', plan_interest: 'starter', message: 'More teams now' },
    });
    const update = calls.find((c) => c.table === 'leads' && c.op === 'update');
    expect(update).toMatchObject({ filters: { id: 'lead-1' } });
    expect(Object.keys(update?.payload as object)).toEqual(['updated_at']);
  });

  it('should report a failed follow-up write without touching the lead', async () => {
    const { db, calls } = fakeDb({
      'leads.insert': { error: { code: '23505', message: 'duplicate' } },
      'leads.select': { data: { id: 'lead-1' } },
      'lead_inquiries.insert': { error: { message: 'boom' } },
    });
    expect(await saveLead(db, input({ plan: 'pro' }))).toMatchObject({ ok: false });
    expect(calls.some((c) => c.table === 'leads' && c.op === 'update')).toBe(false);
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
