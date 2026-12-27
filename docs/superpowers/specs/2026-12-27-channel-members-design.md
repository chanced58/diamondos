# Channel members: add, remove, and end access when someone leaves the team

Status: approved by the user on 2026-12-27. Lines marked **Call** were decided while designing, not by the user.

## Why

Removing someone from a team leaves their `channel_members` rows, so they can still read the team's channels, new messages included. (Posting has been closed since `20261231230000`.) Coaches also have no way to choose who is in a channel.

## What people get

- Leaving a team ends access to its channels and direct messages at once, however the person was removed. People removed in the past are cleaned up.
- Each announcement and topic channel has a **Members** screen on web and mobile, where coaches add people from the team and remove them.
- Coaches can edit a channel's name and description, and who joins it:
  - **Whole team**: people who join the team are added automatically. Every existing channel starts as this.
  - **Chosen people**: only people a coach adds.
- New channel asks the same question. For Chosen people the coach picks the members there.

```
Members · Pitchers                      [ + Add ]
Chosen people · 6 members               [ Edit channel ]
------------------------------------------------
Dana Reyes      Head coach        Always included
Sam Ortiz       Assistant coach            Remove
Alex Kim        Player                     Remove
Jo Kim          Parent                     Remove
```

## Rules

- **Who manages:** active head coaches, assistant coaches and athletic directors of the team, and platform admins; the same people who create and delete channels today. The server checks it on every write. **Call:** league and organization admins are not included.
- **Call:** members of a channel who don't manage it see no Members screen. Parents and players can't browse who else is in a channel, as today.
- Only active members of the team who have an account can be added. Direct messages stay between two people and have no Members screen.
- **Call:** head coaches and athletic directors are always in every announcement and topic channel and can't be removed, so no channel is left without someone to manage it. An assistant coach can be removed, from a coaches' channel included; they then can't open or manage it unless added back.
- Posting follows the channel type, as today: announcements by coaches only, topics by everyone in the channel. There is no per-person posting switch.
- Someone added can read the channel's earlier messages. Add says so, and so does switching a channel to Whole team, which adds everyone.
- Removing someone from a Whole team channel sticks: they stay out until a coach adds them back, even if their role changes or they rejoin the team. Switching a channel to Whole team clears those removals and adds everyone.
- Someone who leaves the team and returns rejoins Whole team channels only.
- **Call:** direct messages keep both names and their history for the person still on the team. The person who left can't open them, and can again if they return.
- **Call:** a role change updates posting: a coach who becomes a parent stops posting announcements, and a new head coach joins every channel.
- **Call:** platform admins who open a team's messages are added to its channels, as today. The list labels them "Platform admin", with no Remove.
- Removing or adding someone sends no notification.

## Approaches

1. **Keep membership in step inside the database (picked).** One function decides who belongs in a team's channels, and a trigger on `team_members` runs it. The web has three separate ways to remove someone and more ways to add them; a trigger covers them all. League channels already work this way (`20261024010000`).
2. Remove channel rows in each web action. Less SQL, but every current and future removal path must remember it, which is how this gap arose.
3. Only tighten the read rules. Closes the leak, but stale members stay in the lists, and it can't support choosing members.

The read rules from 3 are included as a second lock.

## How it works

**Database (one migration)**
- `channels.membership`: `everyone` (default) or `chosen`.
- `channel_removed_members` (channel, user, who removed them, when): people taken out of a Whole team channel. Service role only.
- A sync function and `team_members` trigger apply the rules above on join, leave, role change and delete.
- Service-role functions, each all or nothing, for adding members, removing one, and saving a channel's settings. Creating a channel with its members is one call too.
- Reading channels, their members and messages needs an active seat on the team as well as channel membership; platform admins need only the membership.
- Signed-in users lose direct INSERT, UPDATE and DELETE on `channels`. Today a policy lets head and assistant coaches write any channel row directly, which would skip these rules. No app code relies on it.
- Cleanup deletes announcement and topic rows of people with no active seat, platform admins aside.

**Web server.** Services in `lib/services/messaging/`, used by both the server actions and `/api/m/v1` routes: list members and who can be added, add, remove, save settings. The places that read channels with the service role (`loadChannel`, the web channel page) also check for an active seat, since database read rules don't apply to them. `addToTeamChannels` and `seedDefaultChannels` follow the new rules, so a page load can't put a removed person back.

**Mobile.** Online-only screens; no WatermelonDB change. The phone pulls only recently changed rows, so someone added to an older channel would never receive it. The sync will fetch the channel and its history when the user gains a channel the phone doesn't have. Someone removed loses the channel from their phone on its next sync.

**Older app versions** keep working. Someone added sees the channel, but its earlier messages may be missing until they update.

## Testing

- Database tests: every removal path ends reading; rejoin, role change, removal that sticks, both membership settings, cleanup, and refusal of direct writes.
- Service tests: each role allowed and refused, someone from another team, direct messages, head coach removal.
- Mobile tests: screens for coaches and non-coaches, and history arriving for a newly added channel.

## Release order

Apply the migration to production, then deploy the web, then ship a mobile build. The web that is live now must keep working after the migration is applied.

## Not included

League channels (their membership follows league roles), group direct messages, per-person posting rights, muting, and notifying people when they are added.
