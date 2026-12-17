'use client';

import type { JSX } from 'react';
import type { TeamSponsorsAdminView } from '@/lib/services/teams/team-sponsors';
import { TEAM_SPONSORS_NO_LEAGUE } from '@/lib/services/teams/team-sponsors-copy';
import type { TeamSponsorOwner } from '@/lib/services/promotions/owner';
import {
  deleteTeamSponsorAdAction,
  moveTeamSponsorAdAction,
  saveTeamSponsorAdAction,
  setTeamSponsorDisplayAction,
} from '@/lib/team-sponsors/actions';
import { PromotionsManager, type PromotionActions } from './PromotionsManager';

/** A team's sponsor ads (sponsors only): on the team admin page and the league and platform admin team pages. */
export function TeamSponsorsManager({
  owner,
  initial,
}: {
  owner: TeamSponsorOwner;
  initial: TeamSponsorsAdminView;
}): JSX.Element {
  if (initial.noLeague) {
    return <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">{TEAM_SPONSORS_NO_LEAGUE}</p>;
  }
  const actions: PromotionActions = {
    saveAnnouncement: async () => 'Teams have no announcements.',
    saveSponsorAd: (fields) => saveTeamSponsorAdAction({ ownerKind: owner.kind, ownerId: owner.id, ...fields }),
    deleteItem: (_kind, id) => deleteTeamSponsorAdAction(owner, id),
    moveItem: (_kind, id, direction) => moveTeamSponsorAdAction(owner, id, direction),
    setDisplay: (_kind, display) => setTeamSponsorDisplayAction(owner, display),
  };
  return <PromotionsManager owner={owner} initial={initial} actions={actions} kinds={['sponsorAds']} />;
}
