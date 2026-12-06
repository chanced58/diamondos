import { z } from 'zod';
import { isValidTimeZone } from '../utils/date';

/**
 * League announcements and sponsor ads on the league home (the public
 * /l/:slug page and the mobile league home). League admins on a plan with
 * league management manage them; see LeagueAnnouncement / SponsorAd in
 * CLAUDE.md.
 */

/** How the league home shows a kind: off, everything at once, or one at a time. */
export const PROMOTION_DISPLAYS = ['hidden', 'constant', 'slideshow'] as const;
export type PromotionDisplay = (typeof PROMOTION_DISPLAYS)[number];

export const PROMOTION_KINDS = ['announcements', 'sponsorAds'] as const;
export type PromotionKind = (typeof PROMOTION_KINDS)[number];

export const MAX_LEAGUE_ANNOUNCEMENTS = 20;
export const MAX_LEAGUE_SPONSOR_ADS = 30;
export const SLIDESHOW_INTERVAL_MS = 6000;
export const LEAGUE_MEDIA_MAX_BYTES = 5 * 1024 * 1024;
export const LEAGUE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

const HTTP_LINK_MESSAGE = 'Links must start with http:// or https://.';

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** An optional http(s) link; blank reads as none. */
const linkUrlSchema = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(z.string().max(2048, 'Links can be at most 2048 characters.').refine(isHttpUrl, HTTP_LINK_MESSAGE).nullable())
  .nullable();

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Date(ms).toISOString().slice(0, 10) === value;
}

const dateSchema = z.string().refine(isCalendarDate, 'Enter a real date.').nullable();
const timeZoneSchema = z.string().min(1).max(64).refine(isValidTimeZone, 'Unknown time zone.');
const leagueIdSchema = z.string().uuid();
/** The row's `updated_at` when the editor opened it: an edit of a row changed since is refused. */
const expectedUpdatedAtSchema = z.string().min(1).max(64).optional();
const EDIT_VERSION_MESSAGE = 'Reload the page and try the edit again.';

export const leaguePromotionsInputSchema = z.object({ leagueId: leagueIdSchema });

export const saveLeagueAnnouncementInputSchema = z.object({
  leagueId: leagueIdSchema,
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, 'Give the announcement a title.').max(120, 'Titles can be at most 120 characters.'),
  body: z.string().trim().max(2000, 'Messages can be at most 2000 characters.').default(''),
  imagePath: z.string().min(1).max(512).nullable(),
  linkUrl: linkUrlSchema,
  endsOn: dateSchema,
  timeZone: timeZoneSchema,
  expectedUpdatedAt: expectedUpdatedAtSchema,
}).refine((item) => !item.id || Boolean(item.expectedUpdatedAt), { message: EDIT_VERSION_MESSAGE, path: ['expectedUpdatedAt'] });
export type SaveLeagueAnnouncementInput = z.input<typeof saveLeagueAnnouncementInputSchema>;

export const saveLeagueSponsorAdInputSchema = z
  .object({
    leagueId: leagueIdSchema,
    id: z.string().uuid().optional(),
    sponsorName: z.string().trim().min(1, "Enter the sponsor's name.").max(80, 'Sponsor names can be at most 80 characters.'),
    imagePath: z.string().min(1, 'Add a photo for the ad.').max(512),
    linkUrl: linkUrlSchema,
    startsOn: dateSchema,
    endsOn: dateSchema,
    timeZone: timeZoneSchema,
    expectedUpdatedAt: expectedUpdatedAtSchema,
  })
  .refine((ad) => !ad.startsOn || !ad.endsOn || ad.endsOn >= ad.startsOn, {
    message: "The end date can't be before the start date.",
    path: ['endsOn'],
  })
  .refine((ad) => !ad.id || Boolean(ad.expectedUpdatedAt), { message: EDIT_VERSION_MESSAGE, path: ['expectedUpdatedAt'] });
export type SaveLeagueSponsorAdInput = z.input<typeof saveLeagueSponsorAdInputSchema>;

export const leaguePromotionItemInputSchema = z.object({ leagueId: leagueIdSchema, id: z.string().uuid() });

export const moveLeaguePromotionInputSchema = z.object({
  leagueId: leagueIdSchema,
  id: z.string().uuid(),
  direction: z.enum(['up', 'down']),
});

export const setLeaguePromotionDisplayInputSchema = z.object({
  leagueId: leagueIdSchema,
  kind: z.enum(PROMOTION_KINDS),
  display: z.enum(PROMOTION_DISPLAYS),
});
