'use client';

import type { JSX } from 'react';
import type { PromotionsAdminView } from '@/lib/services/promotions/promotion-core';
import { PromotionsManager, type PromotionActions } from '@/components/promotions/PromotionsManager';
import {
  deleteOrganizationAnnouncementAction,
  deleteOrganizationSponsorAdAction,
  moveOrganizationAnnouncementAction,
  moveOrganizationSponsorAdAction,
  saveOrganizationAnnouncementAction,
  saveOrganizationSponsorAdAction,
  setOrganizationPromotionDisplayAction,
} from './actions';

/**
 * The organization's announcements and sponsor ads for its home page (and,
 * when ticked, its league homes). On the Announcements & sponsors page under
 * the organization Home page and under the platform admin organization Home tab.
 */
export function OrganizationPromotionsManager({
  organizationId,
  initial,
}: {
  organizationId: string;
  initial: PromotionsAdminView;
}): JSX.Element {
  const actions: PromotionActions = {
    saveAnnouncement: (fields) => saveOrganizationAnnouncementAction({ organizationId, ...fields }),
    saveSponsorAd: (fields) => saveOrganizationSponsorAdAction({ organizationId, ...fields }),
    deleteItem: (kind, id) =>
      kind === 'announcements'
        ? deleteOrganizationAnnouncementAction(organizationId, id)
        : deleteOrganizationSponsorAdAction(organizationId, id),
    moveItem: (kind, id, direction) =>
      kind === 'announcements'
        ? moveOrganizationAnnouncementAction(organizationId, id, direction)
        : moveOrganizationSponsorAdAction(organizationId, id, direction),
    setDisplay: (kind, display) => setOrganizationPromotionDisplayAction(organizationId, kind, display),
  };
  return <PromotionsManager owner={{ kind: 'organization', id: organizationId }} initial={initial} actions={actions} />;
}
