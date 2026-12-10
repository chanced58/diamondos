import type { SupabaseClient } from '@supabase/supabase-js';
import { SubscriptionTier, DEFAULT_TIER_FEATURES } from '@baseball/shared';
import { loadOrganizationHomeData } from '../load';

jest.mock('@/lib/features/effective-features', () => ({ loadLeagueFeatures: jest.fn(), loadOrganizationFeatures: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const { loadOrganizationFeatures } = jest.requireMock('@/lib/features/effective-features') as { loadOrganizationFeatures: jest.Mock };

const ORG_ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2027-05-01T12:00:00.000Z');

type Row = Record<string, unknown>;

/** Answers each table from rows filtered by every eq(); maybeSingle gives the first. */
function fakeDb(tables: Record<string, Row[]>) {
  const db = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      const rows = () => (tables[table] ?? []).filter((row) => filters.every(([key, value]) => row[key] === value));
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (key: string, value: unknown) => {
          filters.push([key, value]);
          return builder;
        },
        order: () => builder,
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
      };
      return builder;
    },
    storage: {
      from: (bucket: string) => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${bucket}/${path}` } }) }),
    },
  };
  return db as unknown as SupabaseClient;
}

const organization = (overrides: Row = {}): Row => ({
  id: ORG_ID,
  name: 'Metro Youth Baseball',
  slug: 'metro',
  logo_url: null,
  state_code: 'TX',
  auto_created: false,
  announcements_display: 'constant',
  sponsor_ads_display: 'constant',
  ...overrides,
});

const league = (id: string, name: string, overrides: Row = {}): Row => ({
  id,
  name,
  slug: id,
  setup_completed_at: '2026-01-01T00:00:00Z',
  logo_url: null,
  current_season: '2027',
  organization_id: ORG_ID,
  ...overrides,
});

const announcement = (id: string, flagged: boolean, endsAt: string | null = null): Row => ({
  id,
  organization_id: ORG_ID,
  title: `Title ${id}`,
  body: '',
  image_path: null,
  link_url: null,
  ends_at: endsAt,
  sort_order: 0,
  show_on_league_homes: flagged,
});

beforeEach(() => {
  loadOrganizationFeatures.mockReset().mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.PRO as SubscriptionTier]);
});

describe('loadOrganizationHomeData', () => {
  it('should give null for an unknown slug', async () => {
    expect(await loadOrganizationHomeData(fakeDb({ organizations: [organization()] }), 'nope', NOW)).toBeNull();
  });

  it('should give null for an automatic organization', async () => {
    expect(await loadOrganizationHomeData(fakeDb({ organizations: [organization({ auto_created: true })] }), 'metro', NOW)).toBeNull();
  });

  it('should list the shown leagues and every current item, flagged or not', async () => {
    const db = fakeDb({
      organizations: [organization()],
      leagues: [league('senior', 'Senior'), league('adult', 'Adult'), league('other', 'Other', { organization_id: 'elsewhere' })],
      organization_home_hidden_leagues: [{ league_id: 'senior', organization_id: ORG_ID }],
      organization_announcements: [announcement('a1', false), announcement('a2', true), announcement('ended', false, '2027-04-01T00:00:00.000Z')],
    });
    const data = await loadOrganizationHomeData(db, 'metro', NOW);
    expect(data?.organization).toEqual({ id: ORG_ID, name: 'Metro Youth Baseball', slug: 'metro', logoUrl: null, stateCode: 'TX' });
    expect(data?.leagues.map((item) => item.id)).toEqual(['adult']);
    expect(data?.announcements?.items.map((item) => item.id)).toEqual(['a1', 'a2']);
  });

  it('should show no items when the organization plan lacks league management, but still the leagues', async () => {
    loadOrganizationFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier]);
    const db = fakeDb({
      organizations: [organization()],
      leagues: [league('adult', 'Adult')],
      organization_announcements: [announcement('a1', true)],
    });
    const data = await loadOrganizationHomeData(db, 'metro', NOW);
    expect(data?.announcements).toBeNull();
    expect(data?.leagues).toHaveLength(1);
  });

  it('should show items even when no league can be shown', async () => {
    const db = fakeDb({
      organizations: [organization()],
      leagues: [league('setup', 'Setup', { setup_completed_at: null })],
      organization_announcements: [announcement('a1', false)],
    });
    const data = await loadOrganizationHomeData(db, 'metro', NOW);
    expect(data?.leagues).toEqual([]);
    expect(data?.announcements?.items).toHaveLength(1);
  });

  it('should show no announcements when the organization hides them', async () => {
    const db = fakeDb({
      organizations: [organization({ announcements_display: 'hidden' })],
      organization_announcements: [announcement('a1', false)],
    });
    expect((await loadOrganizationHomeData(db, 'metro', NOW))?.announcements).toBeNull();
  });
});
