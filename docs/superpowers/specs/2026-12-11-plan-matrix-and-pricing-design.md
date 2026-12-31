# Plan matrix and pricing page

Date: 2026-12-11. Status: agreed.

Changed on 2026-12-30: there are now four plans (Free, Starter, Pro, All-Star) with a new matrix.
See `2026-12-30-four-plan-tiers-design.md`; the plan names and contents below are the earlier ones.

## Goal

One matrix decides what each team plan (Free, Starter, Pro) includes. The app enforces every
row, `/admin/plans` edits it, and the public `/pricing` page is generated from it, so what we
sell, what the admin panel says and what the app does can't drift apart.

## Principles

- **Players and parents are never gated by plan.** Every plan, Free included, lets a coach invite
  players and parents. Invited players and parents log in to see the team schedule and stats.
  Invitations are not tied to a plan: adding a player with an email, or editing a player to give
  them a new email, invites them on every plan.
- **Messaging is a paid team feature.** Announcements, topic channels, direct messages and push
  notifications are on every paid plan and not on Free.
- **AI features are Pro only.** The model costs money per call, so it is limited to the top tier.
- A capability with no feature key is on every plan. Every key in the catalog is enforced: in the
  web service (the authoritative check), the web and mobile UI (hidden when off), and the edge
  function where one does the work.

## The matrix

✓ = included. "No key" = every plan, nothing to enforce.

| Capability | Key | Free | Starter | Pro |
|---|---|---|---|---|
| Roster, schedule, games, events, seasons, RSVPs | No key | ✓ | ✓ | ✓ |
| Scoring (offline, pitch by pitch), live score viewer | No key | ✓ | ✓ | ✓ |
| Box scores and standard season stats | No key | ✓ | ✓ | ✓ |
| Player invitations and logins | No key | ✓ | ✓ | ✓ |
| Tournaments, facilities, calendar feed, coach training | No key | ✓ | ✓ | ✓ |
| Parent invitations and child links | `parent_access` | ✓ | ✓ | ✓ |
| Coaching staff | `unlimited_staff` | up to 3 | unlimited | unlimited |
| Team announcements | `announcement_channels` | | ✓ | ✓ |
| Topic channels | `topic_channels` | | ✓ | ✓ |
| Direct messages | `direct_messages` | | ✓ | ✓ |
| Push notifications | `push_notifications` | | ✓ | ✓ |
| Pitch type & location, spray charts | `pitch_type_location`, `spray_charts` | | ✓ | ✓ |
| Advanced batting and pitching stats | `advanced_batting_stats`, `advanced_pitching_stats` | | ✓ | ✓ |
| Pitch count compliance and the bullpen planner | `pitch_count_compliance` | | ✓ | ✓ |
| MaxPreps export | `maxpreps_export` | | ✓ | ✓ |
| Practice planning, drill library, templates | `practice_planning` | | ✓ | ✓ |
| Player documents, injury and availability flags | `player_documents` | | ✓ | ✓ |
| Goals and notes | `player_development` | | ✓ | ✓ |
| Opponent tracking and AI scouting cards | `opponent_tracking` | | | ✓ |
| League stats and team comparison | `league_wide_stats` | | | ✓ |
| AI practice drafts, game prep, AI summaries | `ai_practice` | | | ✓ |
| Custom branding | `custom_branding` | | | ✓ |
| League management | `league_management` | | | ✓ (league or organization plan) |
| Player Pro (recruiting profile) | `player_pro` | add-on | add-on | add-on |

`multi_team_billing` leaves the catalog: it describes how a plan is billed, not a feature.

Migration `20261223000000_plan_matrix.sql` adds the new keys and the `practice` category, removes
`multi_team_billing` (its tier rows and overrides go with it) and resets the tier map to this
table, writing every changed tier row to `plan_feature_audit` with a null actor.
`DEFAULT_TIER_FEATURES`, `FREE_STAFF_LIMIT` and `FEATURE_CATALOG` in `@baseball/shared` mirror it;
`feature-catalog.test.ts` parses the migration to hold them equal.

## Enforcement

The pattern: a web service checks `requireTeamFeature(db, teamId, Feature.X)`
(`apps/web/src/lib/services/plan-gate.ts`) after authorizing the actor, answering `forbidden`
with "This team's plan doesn't include <label>." Web pages and links hide what the team lacks.
Mobile hides it with `useCan(Feature.X)`, using the features `/api/m/v1/me` sends.

- **Announcements**: the web and mobile channel lists, the dashboard's announcements, posting
  from the dashboard and creating an announcement channel. A team's announcement channel is still
  created and filled with system event posts, so it appears with its history on upgrade. Posting
  in a channel is a direct insert under RLS (web thread, mobile), as for topic channels and
  direct messages today: the gate there is the hidden channel, not RLS.
- **Coaching staff**: inviting staff, and changing a player or parent into a staff role, are
  refused while the team has `FREE_STAFF_LIMIT` (3) staff (active non-player, non-parent members
  plus pending invitations in those roles) and lacks `unlimited_staff`. Existing staff are never
  removed. Accepting an invitation is not re-checked: it was counted when sent.
- **Push notifications**: the callers that know the team (practice reminders, pitch count alerts,
  league game reconciliation) skip the push for a team without the feature.
- **MaxPreps export**: the edge function now requires a signed-in coach of the game's team and
  the feature (it previously had no caller check).
- **Pitch type & location, spray charts**: the start-game toggles (web and mobile) are hidden
  and recorded off for a team without the feature; the web start action forces them off.
- **AI scouting cards** follow `opponent_tracking`; **the bullpen planner** follows
  `pitch_count_compliance`; **AI practice drafts, game prep and summaries** need `ai_practice`
  (as well as `practice_planning`); **League stats and Team comparison** move from
  `opponent_tracking` to `league_wide_stats`.
- **Player documents and availability**, **goals and notes**: the services, pages and mobile
  screens. Personal goals belong to a login, not a team, so they need `player_development` on
  at least one of the login's active teams. Injury flags still hide drills a player can't do.

## Existing Free teams

A team with no counting plan is on Free. On deploy, Free teams lose team announcements, player
documents and availability, goals and notes, the bullpen planner and AI scouting cards. Their
data is kept and comes back on upgrade. Grant a team a feature without a plan with an override
at `/admin/features`.

## Pricing page

`/pricing` (public, `apps/web/src/app/pricing/`) shows a card per plan and a comparison table,
built by `buildPricingModel` (`apps/web/src/lib/pricing/pricing-plans.ts`) from the catalog and
the live tier map (`loadPricingModel`, service role; a failed read falls back to the defaults and
reports `pricing.load`). Rows with no key come from `CORE_INCLUDED` in the same file. Prices are
placeholders in `PLAN_PRICES` (`apps/web/src/lib/pricing/prices.ts`): `amount: null` reads
"Pricing coming soon". Every button goes to `/contact?plan=<tier>`, since teams are created by
platform admins and there is no checkout.

## Contact page

`/contact` is a public form (name, email, organization, state, plan of interest, optional
message, honeypot), posted to `POST /api/leads`, which stores it in `leads` (new columns
`plan_interest`, `message`, `updated_at`) and emails sales. A repeat submission from the same email
updates the lead and notifies sales again. Platform admins read leads at `/admin/leads`.
