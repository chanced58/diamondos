# Message alerts and unread badges

Status: approved by the user on 2026-12-26 (calls marked **Call** were made while planning).

## Why

A coach scheduled a game and messaged a player. The player's phone holds a push token, but nothing sends a push for messages or announcements, and nothing in the app marks them unread.

## What people get

- **Push** for announcements and direct messages, to everyone in the channel but the sender. Tapping opens the conversation. Topic channels send none.
- **Unread badges** in the mobile app: a count on the Messages tab (announcements and direct messages) and a dot on every unread channel, topic channels included. They update live while the app is open and clear when the channel is opened on web or phone.
- **Game changes**: new and cancelled games already post an announcement when the coach chooses Notify team, so they push. Editing a game's time or place gains the same choice.
- Existing messages start as read.

## Rules

- Recipients are channel members who are also active members of the channel's team.
- Push needs `push_notifications` plus `announcement_channels` or `direct_messages` on the team's plan. Badges ignore channels the plan hides.
- A message written more than 6 hours ago (a phone's offline queue) sends no push. The phone sends when it was written as `messages.composed_at`, since the server stamps `created_at` on arrival.
- **Call:** an announcement push is titled with the team name and reads "Sender: text"; a direct message is titled with the sender's name. Text is cut at 150 characters.
- **Call:** no banner for the conversation already on screen.
- Reading a channel reads it up to the newest message shown, so one that arrives unseen stays unread.
- Only a channel member active on the team, or a platform admin, may post.
- **Call:** the tab count covers all the user's teams, and a team switcher chip shows a dot when that team has unread messages, so a count is never unexplained.
- **Call:** a member's messages from before they joined are read. Their own and deleted messages never count.
- **Call:** Notify team on an edit defaults off, as on the other forms, and posts only when the start time or venue changed on a game still `scheduled`.

## Approaches

1. **Database trigger on `messages` (picked).** One place, whichever client saved the message; reuses `private.job_http`, already configured in production.
2. Send from the web services. Misses messages the phone and web insert directly under RLS.
3. Send from each client. Same gap, and a client can't be trusted to push to others.

Unread counts come from the server (`last_read_at`), not the phone's mirror: no WatermelonDB schema change, and reading on the web clears the phone.

## Not included

League channels, web badges, per-channel mute, app icon badge, and game edits made by league admins from League Games.
