import { FREE_STAFF_LIMIT, Feature } from './tiers';

/**
 * What losing each feature does, for the billing review step. Every line
 * follows the code that enforces the feature (see the Consequence text table
 * in docs/superpowers/specs/2026-12-20-self-serve-billing-design.md); the
 * gain line is the feature's FEATURE_CATALOG description. A team's text speaks
 * about the team, an organization's about its leagues and teams.
 */

export type BillingOwnerType = 'team' | 'organization';

export interface ChangeFacts {
  /** Coaching staff on the team, pending invitations included. */
  staff?: number;
  /** Teams of the organization with as many staff as the Free limit or more. */
  teamsAtStaffLimit?: number;
  documents?: number;
  /** Messages in the team announcement channel. */
  announcements?: number;
  topicChannels?: number;
}

export interface FeatureChangeCopy {
  appliesTo: readonly BillingOwnerType[];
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

const staffLimitLine = `You can have up to ${FREE_STAFF_LIMIT} coaching staff.`;

function staffLoss(owner: BillingOwnerType, facts: ChangeFacts): string {
  if (owner === 'team') {
    if (facts.staff === undefined || facts.staff < FREE_STAFF_LIMIT) return staffLimitLine;
    return `You have ${facts.staff} coaching staff, pending invitations included. They all stay, but you can't add staff while you have ${FREE_STAFF_LIMIT} or more.`;
  }
  const teams = facts.teamsAtStaffLimit ?? 0;
  if (teams < 1) return `Each team can have up to ${FREE_STAFF_LIMIT} coaching staff.`;
  const verb = teams === 1 ? 'has' : 'have';
  const pronoun = teams === 1 ? 'Its staff all stay' : 'Their staff all stay';
  return `${count(teams, 'team')} ${verb} ${FREE_STAFF_LIMIT} or more coaching staff, pending invitations included. ${pronoun}, but ${teams === 1 ? 'it' : 'they'} can't add staff. Other teams can have up to ${FREE_STAFF_LIMIT} coaching staff.`;
}

function keptWithCount(n: number | undefined, singular: string, plural?: string): string {
  return n && n > 0 ? `Kept. ${count(n, singular, plural)} stay saved.` : 'Kept.';
}

export const PLAN_CHANGE_COPY: Readonly<Record<Feature, FeatureChangeCopy>> = {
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
  [Feature.OPPONENT_TRACKING]: plain(
    'Opponent stats and AI scouting cards are hidden for your team.',
    'Opponent stats and AI scouting cards are hidden for your teams.',
    'Kept.',
  ),
  [Feature.LEAGUE_WIDE_STATS]: plain(
    'League Stats and Team Comparison are hidden for your team.',
    'League Stats and Team Comparison are hidden for your teams.',
    'Kept.',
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
  [Feature.TOPIC_CHANNELS]: {
    appliesTo: BOTH,
    loss: perOwner(
      "Topic channels leave everyone's list and no new ones can be made.",
      "Topic channels leave everyone's list on your teams and no new ones can be made.",
    ),
    data: (facts) => keptWithCount(facts.topicChannels, 'channel'),
  },
  [Feature.DIRECT_MESSAGES]: plain(
    "Direct messages leave everyone's list and no new ones can be started.",
    "Direct messages leave everyone's list on your teams and no new ones can be started.",
    'Kept.',
  ),
  [Feature.PUSH_NOTIFICATIONS]: plain(
    "Practice reminders, pitch count alerts and alerts about scorebooks that don't match stop.",
    "Practice reminders, pitch count alerts and alerts about scorebooks that don't match stop for your teams.",
    null,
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
  [Feature.PITCH_COUNT_COMPLIANCE]: plain(
    'Pitch count alerts and the bullpen planner stop. You must track pitch limits yourself.',
    'Pitch count alerts and the bullpen planner stop for your teams. Your coaches must track pitch limits themselves.',
    'Pitches are still recorded.',
  ),
  [Feature.MAXPREPS_EXPORT]: plain(
    'MaxPreps exports stop. MaxPreps covers high school teams only.',
    'MaxPreps exports stop for your teams. MaxPreps covers high school teams only.',
    'Games are kept.',
  ),
  [Feature.CUSTOM_BRANDING]: plain(
    "Your team's logo and colors stay, but they can't be changed. Team sponsors stop showing, unless your league's plan includes league management.",
    "Your teams' logos and colors stay, but they can't be changed. Team sponsors stop showing, unless a league's plan includes league management.",
    'Kept.',
  ),
  [Feature.LEAGUE_MANAGEMENT]: {
    appliesTo: ORGANIZATION_ONLY,
    loss: () =>
      "Announcements and sponsors stop showing on your organization's home page and on your leagues' pages, and so do sponsors of league-owned teams. Games, fields, the schedule builder, import and the League links leave the menus.",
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
