import type { LeagueTeam } from '@/lib/league-home/league-teams';
import { teamHref } from '@/lib/league-home/team-href';
import { TeamInitials } from '@/components/ui/TeamInitials';

interface TeamGroup {
  key: string;
  heading: string | null;
  teams: LeagueTeam[];
}

/** One group per division that has teams, in the given order; teams with no division go last under "Other". */
function groupTeams(teams: LeagueTeam[], divisions: Array<{ id: string; name: string }>): TeamGroup[] {
  const groups: TeamGroup[] = divisions
    .map((d) => ({ key: d.id, heading: d.name, teams: teams.filter((t) => t.divisionId === d.id) }))
    .filter((g) => g.teams.length > 0);
  const known = new Set(divisions.map((d) => d.id));
  const rest = teams.filter((t) => !t.divisionId || !known.has(t.divisionId));
  if (rest.length > 0) groups.push({ key: 'other', heading: groups.length > 0 ? 'Other' : null, teams: rest });
  return groups;
}

export function TeamsSection({
  slug,
  season,
  teams,
  divisions,
}: {
  slug: string;
  season?: string;
  teams: LeagueTeam[];
  /** The league's divisions in display order. */
  divisions: Array<{ id: string; name: string }>;
}): JSX.Element {
  return (
    <section>
      <h2 className="display mb-3 text-xl font-bold">Teams</h2>
      {teams.length === 0 ? (
        <p className="text-sm text-app-fg-subtle">No teams yet.</p>
      ) : (
        <div className="space-y-6">
          {groupTeams(teams, divisions).map((group) => (
            <div key={group.key} className="space-y-2">
              {group.heading ? (
                <h3 className="text-xs font-semibold uppercase tracking-wider text-app-fg-muted">{group.heading}</h3>
              ) : null}
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                {group.teams.map((team) => (
                  <li key={team.id}>
                    <a
                      href={teamHref(slug, team.id, season)}
                      className="flex items-center gap-2 rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm font-medium text-app-fg hover:underline"
                    >
                      {team.logoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={team.logoUrl} alt="" className="logo-chip h-8 w-8 shrink-0 rounded object-contain" />
                      ) : (
                        <TeamInitials name={team.name} className="h-8 w-8 rounded text-xs" />
                      )}
                      <span className="min-w-0 truncate">{team.name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
