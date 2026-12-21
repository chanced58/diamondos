import { DEFAULT_ORGANIZATION_HOME_LAYOUT, type OrganizationHomeLayout } from '@baseball/shared';
import { homeSectionNotes, loadOrganizationHomeSettings, saveOrganizationHomeLayout } from '../organization-home-layout';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { ACTOR, LEAGUE_ID, ORG_ID, orgDb, orgSeat, platformAdmin } from './helpers';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/league-home/promotions', () => ({
  ...jest.requireActual('@/lib/league-home/promotions'),
  organizationPromotionsAllowed: jest.fn().mockResolvedValue(true),
}));

const NOW = new Date('2027-05-01T12:00:00.000Z');
const layout: OrganizationHomeLayout = { main: ['leagues', 'register', 'announcements'], side: ['sponsors'] };
const realOrganization: FakeResult = { data: { auto_created: false, home_layout: null } };

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('saveOrganizationHomeLayout', () => {
  it('should save the layout for an organization admin', async () => {
    const fake = orgDb({ 'organization_staff.select': orgSeat, 'organizations.select': realOrganization });
    expect(await saveOrganizationHomeLayout(fake.db, ACTOR, { organizationId: ORG_ID, layout })).toEqual({ ok: true, data: { layout } });
    expect(fake.updatedIn('organizations')).toEqual([{ payload: { home_layout: layout }, filters: { id: ORG_ID } }]);
  });

  it('should save the layout for a platform admin with no seat', async () => {
    const fake = orgDb({
      'organization_staff.select': { data: null },
      'user_profiles.select': platformAdmin,
      'organizations.select': (_call: FakeCall) => ({ data: { id: ORG_ID, name: 'Valley', slug: 'valley', auto_created: false } }),
    });
    expect(await saveOrganizationHomeLayout(fake.db, 'platform-admin', { organizationId: ORG_ID, layout })).toMatchObject({ ok: true });
  });

  it('should answer not found, and write nothing, for someone with no seat', async () => {
    const fake = orgDb({ 'organization_staff.select': { data: null }, 'user_profiles.select': { data: { is_platform_admin: false } } });
    expect(await saveOrganizationHomeLayout(fake.db, 'stranger', { organizationId: ORG_ID, layout })).toMatchObject({ ok: false, code: 'not_found' });
    expect(fake.updatedIn('organizations')).toEqual([]);
  });

  it('should refuse an automatic organization', async () => {
    const fake = orgDb({ 'organization_staff.select': orgSeat, 'organizations.select': { data: { auto_created: true } } });
    expect(await saveOrganizationHomeLayout(fake.db, ACTOR, { organizationId: ORG_ID, layout })).toMatchObject({ ok: false, code: 'conflict' });
    expect(fake.updatedIn('organizations')).toEqual([]);
  });

  it('should refuse a layout that leaves a section out', async () => {
    const fake = orgDb({});
    expect(await saveOrganizationHomeLayout(fake.db, ACTOR, { organizationId: ORG_ID, layout: { main: ['leagues'], side: [] } })).toMatchObject({
      ok: false,
      code: 'invalid',
    });
  });

  it('should answer a generic failure when the write fails', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': realOrganization,
      'organizations.update': { error: { message: 'boom' } },
    });
    expect(await saveOrganizationHomeLayout(fake.db, ACTOR, { organizationId: ORG_ID, layout })).toEqual({
      ok: false,
      code: 'failed',
      error: 'Something went wrong. Please try again.',
    });
  });
});

describe('loadOrganizationHomeSettings', () => {
  const leagues: FakeResult = { data: [{ id: LEAGUE_ID, name: 'Adult A', slug: 'adult-a', setup_completed_at: '2026-01-01' }] };

  it('should give the saved layout, the leagues and a note per section', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': { data: { auto_created: false, home_layout: layout, announcements_display: 'constant', sponsor_ads_display: 'hidden' } },
      'leagues.select': leagues,
      'organization_home_hidden_leagues.select': { data: [] },
      'organization_announcements.select': { data: [] },
      'organization_sponsor_ads.select': { data: [] },
      'registration_periods.select': { data: null },
    });
    const result = await loadOrganizationHomeSettings(fake.db, ACTOR, { organizationId: ORG_ID }, NOW);
    expect(result).toMatchObject({
      ok: true,
      data: {
        autoCreated: false,
        layout,
        leagues: [{ id: LEAGUE_ID }],
        notes: { leagues: { shown: true, note: '1 showing' }, sponsors: { shown: false, note: 'Hidden' } },
      },
    });
  });

  it('should give the default layout when none is saved', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': realOrganization,
      'leagues.select': leagues,
      'organization_home_hidden_leagues.select': { data: [] },
      'organization_announcements.select': { data: [] },
      'organization_sponsor_ads.select': { data: [] },
      'registration_periods.select': { data: null },
    });
    const result = await loadOrganizationHomeSettings(fake.db, ACTOR, { organizationId: ORG_ID }, NOW);
    expect(result).toMatchObject({ ok: true, data: { layout: DEFAULT_ORGANIZATION_HOME_LAYOUT } });
  });

  it('should answer not found to someone with no seat', async () => {
    const fake = orgDb({ 'organization_staff.select': { data: null }, 'user_profiles.select': { data: { is_platform_admin: false } } });
    expect(await loadOrganizationHomeSettings(fake.db, 'stranger', { organizationId: ORG_ID }, NOW)).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('homeSectionNotes', () => {
  const always = { startsAt: null, endsAt: null };
  const ended = { startsAt: null, endsAt: '2027-04-01T00:00:00.000Z' };
  const base = {
    registrationOpen: true,
    promotionsAllowed: true,
    announcements: { display: 'constant' as const, items: [always, always] },
    sponsorAds: { display: 'slideshow' as const, items: [always, ended] },
    shownLeagueCount: 2,
  };

  it('should say what is showing', () => {
    expect(homeSectionNotes(base, NOW)).toEqual({
      register: { shown: true, note: 'Showing' },
      announcements: { shown: true, note: '2 showing' },
      leagues: { shown: true, note: '2 showing' },
      sponsors: { shown: true, note: '1 showing' },
    });
  });

  it('should say why a section is not showing', () => {
    const notes = homeSectionNotes(
      { ...base, registrationOpen: false, announcements: { display: 'hidden', items: [always] }, sponsorAds: { display: 'constant', items: [ended] }, shownLeagueCount: 0 },
      NOW,
    );
    expect(notes).toEqual({
      register: { shown: false, note: 'Shows while registration is open' },
      announcements: { shown: false, note: 'Hidden' },
      leagues: { shown: true, note: 'No leagues to show yet' },
      sponsors: { shown: false, note: 'Nothing to show right now' },
    });
  });

  it('should say when the plan leaves announcements and sponsors out', () => {
    const notes = homeSectionNotes({ ...base, promotionsAllowed: false }, NOW);
    expect(notes.announcements).toEqual({ shown: false, note: 'Not included in your plan' });
    expect(notes.sponsors).toEqual({ shown: false, note: 'Not included in your plan' });
  });
});
