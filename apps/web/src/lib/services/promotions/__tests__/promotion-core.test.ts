import { promotionFakeDb } from '../../league-admin/__tests__/promotion-fake-db';
import { movePromotionRow, readPromotionsAdminView, removePromotionMedia, saveSponsorAdItem } from '../promotion-core';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
import { reportError } from '@/lib/errors/report-error';

const TEAM = { kind: 'team', id: 'T1' } as const;
const OPPONENT = { kind: 'opponent_team', id: 'O1' } as const;
const ad = (path: string) => ({
  sponsorName: 'Acme',
  imagePath: path,
  linkUrl: null,
  startsOn: null,
  endsOn: null,
  timeZone: 'America/Chicago',
});

describe('promotion core for team owners', () => {
  it('should insert through insert_team_sponsor_ad', async () => {
    const fake = promotionFakeDb({}, { rpcResult: { data: 'ad-1', error: null } });
    const result = await saveSponsorAdItem(fake.db, 'U', TEAM, ad('teams/T1/ads/a.png'), 30);
    expect(result).toEqual({ ok: true, data: { id: 'ad-1' } });
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0][0]).toBe('insert_team_sponsor_ad');
    expect(fake.rpcCalls[0][1]).toMatchObject({ p_owner_kind: 'team', p_owner_id: 'T1', p_max: 30, p_actor: 'U' });
    expect(fake.rpcCalls[0][1].p_fields).toMatchObject({ sponsor_name: 'Acme', image_path: 'teams/T1/ads/a.png' });
  });

  it('should send the owner kind for a league-owned team', async () => {
    const fake = promotionFakeDb({}, { rpcResult: { data: 'ad-2', error: null } });
    await saveSponsorAdItem(fake.db, 'U', OPPONENT, ad('opponent-teams/O1/ads/a.png'), 30);
    expect(fake.rpcCalls[0][1]).toMatchObject({ p_owner_kind: 'opponent_team', p_owner_id: 'O1' });
  });

  it('should answer conflict at the limit', async () => {
    const fake = promotionFakeDb({}, { rpcResult: { data: null, error: { message: 'limit', hint: 'promotion_limit_reached' } } });
    const result = await saveSponsorAdItem(fake.db, 'U', TEAM, ad('teams/T1/ads/a.png'), 30);
    expect(result).toMatchObject({
      ok: false,
      code: 'conflict',
      error: 'A team can have at most 30 sponsor ads. Delete one first.',
    });
  });

  it('should refuse a photo from another owner before any write', async () => {
    const fake = promotionFakeDb({});
    for (const path of ['teams/other/ads/a.png', 'L1/ads/a.png']) {
      const result = await saveSponsorAdItem(fake.db, 'U', TEAM, ad(path), 30);
      expect(result).toMatchObject({ ok: false, code: 'invalid' });
    }
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('should move through move_team_sponsor_ad', async () => {
    const fake = promotionFakeDb({});
    const result = await movePromotionRow(fake.db, 'U', TEAM, 'sponsorAds', 'ad-1', 'up', 'Sponsor ad not found.');
    expect(result.ok).toBe(true);
    expect(fake.rpcCalls[0]).toEqual([
      'move_team_sponsor_ad',
      { p_owner_kind: 'team', p_owner_id: 'T1', p_id: 'ad-1', p_direction: 'up' },
    ]);
  });

  it('should read only sponsor ads and default the display to hidden', async () => {
    const fake = promotionFakeDb({
      teams: [{ id: 'T1' }],
      team_sponsor_ads: [
        {
          id: 'ad-1',
          team_id: 'T1',
          sponsor_name: 'Acme',
          image_path: 'teams/T1/ads/a.png',
          link_url: null,
          starts_at: null,
          ends_at: null,
          time_zone: 'America/Chicago',
          sort_order: 0,
          updated_at: 'now',
        },
        { id: 'ad-2', team_id: 'T9', sponsor_name: 'Other', image_path: 'x', sort_order: 0 },
      ],
    });
    const read = await readPromotionsAdminView(fake.db, TEAM);
    if ('error' in read) throw new Error('unexpected');
    expect(read.view.announcements).toEqual([]);
    expect(read.view.announcementsDisplay).toBe('hidden');
    expect(read.view.sponsorAdsDisplay).toBe('hidden');
    expect(read.view.sponsorAds.map((item) => item.id)).toEqual(['ad-1']);
  });

  it('should key removal failures by team id', async () => {
    const fake = promotionFakeDb({}, { failRemove: true });
    await removePromotionMedia(fake.db, ['teams/T1/ads/a.png'], { owner: TEAM, actorUserId: 'U' });
    await removePromotionMedia(fake.db, ['p'], { owner: OPPONENT, actorUserId: 'U' });
    const calls = (reportError as jest.Mock).mock.calls;
    expect(calls[0][0]).toBe('team.sponsors');
    expect(calls[0][2].details).toMatchObject({ teamId: 'T1' });
    expect(calls[1][2].details).toMatchObject({ opponentTeamId: 'O1' });
  });
});
