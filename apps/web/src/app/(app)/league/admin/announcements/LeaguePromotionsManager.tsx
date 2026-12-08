'use client';

import type { JSX } from 'react';
import type { LeaguePromotionsAdminView } from '@/lib/services/league-admin/league-promotions';
import { PromotionsManager, type PromotionActions } from '@/components/promotions/PromotionsManager';
import {
  deleteLeagueAnnouncementAction,
  deleteLeagueSponsorAdAction,
  moveLeagueAnnouncementAction,
  moveLeagueSponsorAdAction,
  saveLeagueAnnouncementAction,
  saveLeagueSponsorAdAction,
  setLeaguePromotionDisplayAction,
} from './actions';

/**
 * League admin: the league's announcements and sponsor ads for the league
 * home. On the league admin page and the platform admin league page.
 */
export function LeaguePromotionsManager({
  leagueId,
  initial,
}: {
  leagueId: string;
  initial: LeaguePromotionsAdminView;
}): JSX.Element {
  const actions: PromotionActions = {
    saveAnnouncement: (fields) => saveLeagueAnnouncementAction({ leagueId, ...fields }),
    saveSponsorAd: (fields) => saveLeagueSponsorAdAction({ leagueId, ...fields }),
    deleteItem: (kind, id) =>
      kind === 'announcements' ? deleteLeagueAnnouncementAction(leagueId, id) : deleteLeagueSponsorAdAction(leagueId, id),
    moveItem: (kind, id, direction) =>
      kind === 'announcements'
        ? moveLeagueAnnouncementAction(leagueId, id, direction)
        : moveLeagueSponsorAdAction(leagueId, id, direction),
    setDisplay: (kind, display) => setLeaguePromotionDisplayAction(leagueId, kind, display),
  };
  return <PromotionsManager owner={{ kind: 'league', id: leagueId }} initial={initial} actions={actions} />;
}
