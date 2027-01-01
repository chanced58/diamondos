import { STAFF_LIMIT, Feature } from './tiers';

/**
 * What losing each feature does, for the billing review step. Every line
 * follows the code that enforces the feature (see the Consequence text table
 * in docs/superpowers/specs/2026-12-20-self-serve-billing-design.md); the
 * gain line is the feature's FEATURE_CATALOG description, or `gain` where that
 * promises more than the feature turns on. A team's text speaks about the
 * team, an organization's about its leagues and teams.
 */

export type BillingOwnerType = 'team' | 'organization';

export interface ChangeFacts {
  /** Coaching staff on the team, pending invitations included. */
  staff?: number;
  /** Teams of the organization with as many staff as the staff limit or more. */
  teamsAtStaffLimit?: number;
  documents?: number;
  /** Messages in the team announcement channel. */
  announcements?: number;
  topicChannels?: number;
  /**
   * Where league management changes for an organization, when that isn't both
   * its leagues and its own home page: only its `leagues` (an automatic
   * organization has no home page), or only its `organization_home`, with every
   * league keeping league management.
   */
  leagueManagement?: 'leagues' | 'organization_home';
  /** How many of an organization's leagues change league management, when the others don't. */
  someLeagues?: { changed: number; total: number };
  /**
   * Where the links to a team's league change with its league management: its
   * own plan decides the phone app's, its own or its league's the web menu's.
   */
  leagueLinks?: 'web_and_phone' | 'phone';
  /**
   * What a team's custom branding by itself changes about sponsors on its page,
   * which also show through a league's league management: the `team`'s, or for a
   * team in no league, only `once_in_a_league`. Unset when nothing.
   */
  brandingSponsors?: 'team' | 'once_in_a_league';
  /**
   * How many of an organization's teams have their sponsors change with custom
   * branding, no league they are in having league management before or after.
   * For the others league management keeps them, or its own line tells it.
   */
  brandingSponsorTeams?: number;
}

export interface FeatureChangeCopy {
  appliesTo: readonly BillingOwnerType[];
  /** Replaces the catalog description as the gain line. */
  gain?: (owner: BillingOwnerType, facts: ChangeFacts) => string;
  loss: (owner: BillingOwnerType, facts: ChangeFacts) => string;
  data: (facts: ChangeFacts) => string | null;
}

const BOTH: readonly BillingOwnerType[] = ['team', 'organization'];
const ORGANIZATION_ONLY: readonly BillingOwnerType[] = ['organization'];

function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** A line that reads differently for a team and for an organization. */
function perOwner(team: string, organization: string): (owner: BillingOwnerType) => string {
  return (owner) => (owner === 'team' ? team : organization);
}

function plain(team: string, organization: string, data: string | null): FeatureChangeCopy {
  const loss = perOwner(team, organization);
  return { appliesTo: BOTH, loss: (owner) => loss(owner), data: () => data };
}

const staffLimitLine = `You can have up to ${STAFF_LIMIT} coaching staff.`;

function staffLoss(owner: BillingOwnerType, facts: ChangeFacts): string {
  if (owner === 'team') {
    if (facts.staff === undefined || facts.staff < STAFF_LIMIT) return staffLimitLine;
    return `You have ${facts.staff} coaching staff, pending invitations included. They all stay, but you can't add staff while you have ${STAFF_LIMIT} or more.`;
  }
  const teams = facts.teamsAtStaffLimit ?? 0;
  if (teams < 1) return `Each team can have up to ${STAFF_LIMIT} coaching staff.`;
  const verb = teams === 1 ? 'has' : 'have';
  const pronoun = teams === 1 ? 'Its staff all stay' : 'Their staff all stay';
  return `${count(teams, 'team')} ${verb} ${STAFF_LIMIT} or more coaching staff, pending invitations included. ${pronoun}, but ${teams === 1 ? 'it' : 'they'} can't add staff. Other teams can have up to ${STAFF_LIMIT} coaching staff.`;
}

function keptWithCount(n: number | undefined, singular: string, plural?: string): string {
  return n && n > 0 ? `Kept. ${count(n, singular, plural)} ${n === 1 ? 'stays' : 'stay'} saved.` : 'Kept.';
}

const LEAGUE_MENU_GAIN =
  'Import and the League links show in the menus, and so do games, fields and the schedule builder for leagues that schedule their own games.';
const LEAGUE_MENU_LOSS =
  'Import and the League links leave the menus, and so do games, fields and the schedule builder for leagues that schedule their own games.';

/** The leagues a league management line speaks of, when it isn't all of them. */
interface SomeLeagues {
  pages: string;
  those: string;
  ifScheduling: string;
}

function someLeagues({ changed, total }: NonNullable<ChangeFacts['someLeagues']>): SomeLeagues {
  return {
    pages: `the pages of ${changed} of your ${total} leagues`,
    those: changed === 1 ? 'that league' : 'those leagues',
    ifScheduling: changed === 1 ? 'if it schedules its own games' : 'if they schedule their own games',
  };
}

function leagueManagementGain(owner: BillingOwnerType, facts: ChangeFacts): string {
  if (owner === 'team') {
    return facts.leagueLinks === 'phone'
      ? 'League shows in the More tab in the phone app. The links to your league are already in the web menu.'
      : 'The links to your league show in the web menu, and League shows in the More tab in the phone app.';
  }
  if (facts.leagueManagement === 'organization_home') {
    return "Announcements and sponsors on your organization's home page, which you can also show on your leagues' pages.";
  }
  const home = facts.leagueManagement === 'leagues' ? '' : "your organization's home page and ";
  if (!facts.someLeagues) {
    return `Announcements and sponsors on ${home}your leagues' pages, and sponsors on your teams' pages, league-owned teams included. ${LEAGUE_MENU_GAIN}`;
  }
  const { pages, those, ifScheduling } = someLeagues(facts.someLeagues);
  return `Announcements and sponsors on ${home}${pages}, and sponsors on the pages of teams in ${those}, league-owned teams included. In ${those}, Import and the League links show in the menus, and so do games, fields and the schedule builder ${ifScheduling}.`;
}

/** The team pages whose sponsors stop with their league's league management: all but those `planIncludesSponsors` still allows. */
function teamSponsorsStop(pages: string): string {
  return `Sponsors also stop showing on ${pages}, league-owned teams included, except teams that keep custom branding or are in another league with league management.`;
}

function leagueManagementLoss(owner: BillingOwnerType, facts: ChangeFacts): string {
  if (owner === 'team') {
    return facts.leagueLinks === 'phone'
      ? 'League leaves the More tab in the phone app. The links to your league stay in the web menu.'
      : 'The links to your league leave the web menu, and League leaves the More tab in the phone app.';
  }
  if (facts.leagueManagement === 'organization_home') {
    return "Announcements and sponsors stop showing on your organization's home page, and the ones it shares to your leagues' pages stop showing there.";
  }
  const home = facts.leagueManagement === 'leagues' ? '' : "your organization's home page and on ";
  if (!facts.someLeagues) {
    return `Announcements and sponsors stop showing on ${home}your leagues' pages. ${teamSponsorsStop("your teams' pages")} ${LEAGUE_MENU_LOSS}`;
  }
  const { pages, those, ifScheduling } = someLeagues(facts.someLeagues);
  // A league page shows the organization's items only while the organization has league management too.
  const shared = home ? " The ones your organization shares stop showing on all of your leagues' pages." : '';
  return `Announcements and sponsors stop showing on ${home}${pages}.${shared} ${teamSponsorsStop(`the pages of teams in ${those}`)} In ${those}, Import and the League links leave the menus, and so do games, fields and the schedule builder ${ifScheduling}.`;
}

/** The pages of the organization's teams whose sponsors follow custom branding; null when there are none. */
function brandingSponsorPages(teams = 0): string | null {
  if (teams < 1) return null;
  return teams === 1
    ? 'the page of 1 team in a league without league management'
    : `the pages of ${teams} teams in leagues without league management`;
}

function brandingGain(owner: BillingOwnerType, { brandingSponsors, brandingSponsorTeams }: ChangeFacts): string {
  if (owner === 'organization') {
    const pages = brandingSponsorPages(brandingSponsorTeams);
    return `Add or change your teams' logos and colors.${pages ? ` Sponsors can also show on ${pages}.` : ''}`;
  }
  const line = "Add or change your team's logo and colors.";
  if (brandingSponsors === 'team') return `${line} Sponsors can show on your team's page.`;
  if (brandingSponsors === 'once_in_a_league') return `${line} Sponsors can show on your team's page once it's in a league.`;
  return line;
}

function brandingLoss(owner: BillingOwnerType, { brandingSponsors, brandingSponsorTeams }: ChangeFacts): string {
  if (owner === 'organization') {
    const pages = brandingSponsorPages(brandingSponsorTeams);
    return `Your teams' logos and colors stay, but they can't be changed.${pages ? ` Sponsors stop showing on ${pages}.` : ''}`;
  }
  const sponsors = brandingSponsors === 'team' ? " Sponsors stop showing on your team's page." : '';
  return `Your team's logo and colors stay, but they can't be changed.${sponsors}`;
}

/** `copy` with a gain line in place of the catalog description. */
function withGain(copy: FeatureChangeCopy, team: string, organization = team): FeatureChangeCopy {
  return { ...copy, gain: perOwner(team, organization) };
}

export const PLAN_CHANGE_COPY: Readonly<Record<Feature, FeatureChangeCopy>> = {
  [Feature.UNLIMITED_GAMES]: plain(
    'You can add up to 10 games a year. Games already on the schedule stay and can be scored.',
    'Your teams can add up to 10 games a year each. Games already on the schedule stay and can be scored.',
    'Kept.',
  ),
  [Feature.TOURNAMENTS]: plain(
    'Tournaments are hidden for your team and no new ones can be entered. Tournament games already on the schedule can still be scored.',
    'Tournaments are hidden for your teams and no new ones can be entered. Tournament games already on the schedule can still be scored.',
    'Kept.',
  ),
  [Feature.FACILITIES]: plain(
    'Facility bookings are hidden for your team and no new ones can be made.',
    'Facility bookings are hidden for your teams and no new ones can be made.',
    'Kept.',
  ),
  [Feature.PITCH_TYPE_LOCATION]: plain(
    "Pitch type and location can't be recorded, including in games your team has already started.",
    "Pitch type and location can't be recorded for your teams, including in games already started.",
    'Pitches already recorded are kept.',
  ),
  [Feature.SPRAY_CHARTS]: plain(
    "Hit location can't be recorded, including in games your team has already started.",
    "Hit location can't be recorded for your teams, including in games already started.",
    'Locations already recorded are kept.',
  ),
  [Feature.ADVANCED_BATTING_STATS]: plain(
    'The advanced batting columns are hidden for your team.',
    'The advanced batting columns are hidden for your teams.',
    'They come back if you upgrade again, with all games included.',
  ),
  [Feature.ADVANCED_PITCHING_STATS]: plain(
    'The advanced pitching columns are hidden for your team.',
    'The advanced pitching columns are hidden for your teams.',
    'They come back if you upgrade again, with all games included.',
  ),
  [Feature.OPPONENT_TRACKING]: withGain(
    plain(
      'Opponent stats and AI scouting cards are hidden for your team.',
      'Opponent stats and AI scouting cards are hidden for your teams.',
      'Kept.',
    ),
    "Opponents' season batting and pitching stats, and AI scouting cards.",
  ),
  [Feature.LEAGUE_WIDE_STATS]: withGain(
    plain(
      'League Stats and Team Comparison are hidden for your team.',
      'League Stats and Team Comparison are hidden for your teams.',
      'Kept.',
    ),
    'League Stats and Team Comparison, for teams in a league.',
  ),
  [Feature.UNLIMITED_STAFF]: {
    appliesTo: BOTH,
    loss: staffLoss,
    data: () => "Nobody is removed. Players and parents aren't limited.",
  },
  [Feature.PARENT_ACCESS]: plain(
    "You can't invite parents or link them to players.",
    "Your teams can't invite parents or link them to players.",
    'Parents already linked stay linked.',
  ),
  [Feature.PLAYER_DOCUMENTS]: {
    appliesTo: BOTH,
    loss: perOwner(
      "Player documents, injury flags and availability can't be opened or added for your team.",
      "Player documents, injury flags and availability can't be opened or added for your teams.",
    ),
    data: (facts) => keptWithCount(facts.documents, 'document'),
  },
  [Feature.PLAYER_DEVELOPMENT]: plain(
    "Goals and notes are hidden for your team. A player's personal goals stay available through another team that has Goals & notes.",
    "Goals and notes are hidden for your teams. A player's personal goals stay available through another team that has Goals & notes.",
    'Kept.',
  ),
  [Feature.ANNOUNCEMENT_CHANNELS]: {
    appliesTo: BOTH,
    loss: perOwner(
      "The team announcements channel is hidden and can't be opened or posted to.",
      "The team announcements channel is hidden for your teams and can't be opened or posted to.",
    ),
    data: (facts) =>
      facts.announcements && facts.announcements > 0
        ? `The history is kept, including ${count(facts.announcements, 'message')}.`
        : 'The history is kept.',
  },
  [Feature.TOPIC_CHANNELS]: withGain(
    {
      appliesTo: BOTH,
      loss: perOwner(
        "Topic channels leave everyone's list and no new ones can be made.",
        "Topic channels leave everyone's list on your teams and no new ones can be made.",
      ),
      data: (facts) => keptWithCount(facts.topicChannels, 'channel'),
    },
    'Create channels for separate topics.',
  ),
  [Feature.DIRECT_MESSAGES]: plain(
    "Direct messages leave everyone's list and no new ones can be started.",
    "Direct messages leave everyone's list on your teams and no new ones can be started.",
    'Kept.',
  ),
  [Feature.PUSH_NOTIFICATIONS]: withGain(
    plain(
      "Practice reminders, pitch count alerts and alerts about scorebooks that don't match stop.",
      "Practice reminders, pitch count alerts and alerts about scorebooks that don't match stop for your teams.",
      null,
    ),
    "Push notifications for practice reminders, pitch count alerts and scorebooks that don't match.",
  ),
  [Feature.PRACTICE_PLANNING]: plain(
    'The practice list, templates, drill library and planning from drills are locked. Coaches can still log a practice.',
    'The practice list, templates, drill library and planning from drills are locked for your teams. Coaches can still log a practice.',
    'Kept.',
  ),
  [Feature.AI_PRACTICE]: plain(
    'No more AI practice drafts, game prep plans or practice summaries.',
    'No more AI practice drafts, game prep plans or practice summaries for your teams.',
    'Saved practices are kept.',
  ),
  [Feature.PITCH_COUNT_COMPLIANCE]: withGain(
    plain(
      'Pitch count alerts and the bullpen planner stop. You must track pitch limits yourself.',
      'Pitch count alerts and the bullpen planner stop for your teams. Your coaches must track pitch limits themselves.',
      'Pitches are still recorded.',
    ),
    'Pitch count alerts for teams with a pitch count rule, and the bullpen planner.',
  ),
  [Feature.MAXPREPS_EXPORT]: withGain(
    plain(
      'MaxPreps exports stop. MaxPreps covers high school teams only.',
      'MaxPreps exports stop for your teams. MaxPreps covers high school teams only.',
      'Games are kept.',
    ),
    'Export game data for MaxPreps, for high school teams.',
  ),
  [Feature.CUSTOM_BRANDING]: {
    appliesTo: BOTH,
    gain: brandingGain,
    loss: brandingLoss,
    data: () => 'Kept.',
  },
  [Feature.LEAGUE_MANAGEMENT]: {
    appliesTo: BOTH,
    gain: leagueManagementGain,
    loss: leagueManagementLoss,
    data: () => 'Kept.',
  },
  [Feature.CUSTOM_REGISTRATION_FORM]: {
    appliesTo: ORGANIZATION_ONLY,
    loss: () => 'Your extra registration questions are no longer asked.',
    data: () => 'Questions and answers are kept.',
  },
  [Feature.PLAYER_PRO]: plain(
    "Players covered only by your team's plan lose Player Pro when their grace period ends, and their public profile pages stop showing.",
    "Players covered only by your plans lose Player Pro when their grace period ends, and their public profile pages stop showing.",
    'Profiles, highlights and photos are kept.',
  ),
};
