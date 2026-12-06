# League leaders: percentile qualifier with an own-team floor

## Intent

Rate-stat leaderboards (AVG, OBP, SLG, OPS, QAB%, Hard-Hit%, ERA, WHIP) should rank only
players who carried a real share of the season. A fixed per-game bar (2.0 PA / 0.5 IP per
game, multiplied by the games of the team that has played the most) has to be tuned per level
and holds players on teams that have played fewer games to a bar they can't reach. The bar
should instead follow the league itself, without letting tiny samples onto the boards.

## The rule (approved)

Non-pro leagues (every `leagues.level` except `pro`):

- **Batting:** a player qualifies when they are in the **top 40% of the league by PA** among
  everyone with at least 1 PA, **and** have at least **1 PA per game their own team has played**.
- **Pitching:** the same with innings: top 40% by IP-outs among everyone with at least one out,
  and at least **1 out (⅓ IP) per own-team game**.
- Ties at the percentile cutoff all qualify. The cutoff is the activity of the player at
  position `ceil(0.4 × n)` when sorted by activity, highest first.

Pro leagues keep the MLB rule (3.1 PA and 1.0 IP per team game, no percentile), but the games
are the player's own team's.

A player's bar is `max(percentile cutoff, floor per game × own-team games)` (pro: just the
per-game part). `leader_config.qualifierOverrides.paPerGame` / `ipPerGame`, when set, replace
the per-game amount (the floor for non-pro, the MLB rate for pro).

## Details (builder's calls, approved with the design)

- **Own-team games** = wins + losses + ties of the standings row whose team (`team_id`, else
  `opponent_team_id`) matches the player's snapshot row, capped at the league games used today
  (the most games of any platform team; for an imported season, of any team). A player whose
  team has no standings row uses that league figure. The cap means the floor is never stricter
  than today's basis.
- **Traded players:** the season line sits under the latest team; that team's games count.
- **One cutoff for everyone:** the percentile is computed from all player rows before
  opted-out players are hidden from public viewers, so signed-in and public visitors see the
  same qualifiers.
- **Where it applies:** the league home's League Leaders (web and the mobile league home, which
  reads the same loader), the League Stats page ranks, its "Qualified only" switch and the
  "Needs N more PA/IP" hint, which now measures against the player's own bar.
- Counting stats and team boards are unchanged (no minimum).

## Approaches considered

1. **Percentile with an own-team floor** (picked): adapts to each league's playing time with no
   per-level tuning, while the floor keeps 1–3 PA samples off the boards.
2. **Pure percentile:** simplest, but leagues with many subs and guests drag the cutoff down
   to a handful of PA, and an all-play league pushes it up past regulars who missed a game.
3. **Keep per-game, fix own-team games and expose the override:** easiest to explain, but still
   needs a hand-picked rate per level, which is what prompted the change.

## Non-goals

- No admin screen for the overrides.
- No change to counting-stat boards, team boards or spotlights.
- No new snapshot columns or migration: everything is computed when the page loads.
