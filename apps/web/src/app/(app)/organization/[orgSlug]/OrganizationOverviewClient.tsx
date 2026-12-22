'use client';

import type { FormEvent, JSX } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { OrganizationOverview } from '@baseball/shared';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { FieldList } from '@/components/fields/FieldList';
import { setActiveLeagueAction } from '@/lib/league-admin/active-league-actions';
import { SCHEDULES_GAMES_TRADE_OFF, confirmSchedulesGamesChange } from '@/lib/league-admin/schedules-games-copy';
import {
  addOrganizationAdminAction,
  createOrganizationFieldAction,
  createOrganizationLeagueAction,
  deactivateOrganizationFieldAction,
  removeOrganizationAdminAction,
  setOrganizationLeagueSchedulesGamesAction,
  updateOrganizationAction,
  updateOrganizationFieldAction,
} from './actions';

const CARD = 'bg-white rounded-xl border border-gray-200 overflow-hidden';
const CARD_HEADER = 'px-6 py-4 border-b border-gray-100';
const INPUT = 'w-full text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-500';
const LABEL = 'block text-xs font-medium text-gray-500 mb-1';
const PRIMARY_BUTTON = 'text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50 transition-colors';

function leagueTypeLabel(leagueType: string | null): string {
  if (!leagueType) return 'League';
  return leagueType.charAt(0).toUpperCase() + leagueType.slice(1);
}

interface OrganizationOverviewClientProps {
  overview: OrganizationOverview;
  /** The league the Fields card acts through; null while the organization has none. */
  fieldsLeagueId: string | null;
  fields: PlayingField[];
  /** Whether the Billing page is open to organization admins. */
  showBilling: boolean;
}

export function OrganizationOverviewClient({
  overview,
  fieldsLeagueId,
  fields,
  showBilling,
}: OrganizationOverviewClientProps): JSX.Element {
  const { organization, leagues, admins } = overview;
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState(organization.name);
  const [stateCode, setStateCode] = useState(organization.stateCode ?? '');
  const [logoUrl, setLogoUrl] = useState(organization.logoUrl ?? '');
  const [leagueName, setLeagueName] = useState('');
  const [newLeagueSchedulesGames, setNewLeagueSchedulesGames] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminFirstName, setAdminFirstName] = useState('');
  const [adminLastName, setAdminLastName] = useState('');

  const orgSlug = organization.slug;
  const organizationId = organization.id;

  // React 18 transitions can't be async, so pending is tracked by hand.
  function startTransition(work: () => Promise<void>): void {
    setIsPending(true);
    void work().finally(() => setIsPending(false));
  }

  function begin(): void {
    setError(null);
    setNotice(null);
  }

  function handleSave(event: FormEvent): void {
    event.preventDefault();
    begin();
    startTransition(async () => {
      try {
        const result = await updateOrganizationAction(orgSlug, {
          organizationId,
          name,
          stateCode: stateCode.trim() ? stateCode.trim().toUpperCase() : null,
          logoUrl: logoUrl.trim() ? logoUrl.trim() : null,
        });
        if (result.error) setError(result.error);
        else setNotice('Organization saved.');
      } catch (thrown) {
        logActionFailure('update', organizationId, thrown);
        setError('Something went wrong. Please try again.');
      }
    });
  }

  function handleOpenLeague(leagueId: string): void {
    begin();
    startTransition(async () => {
      // The query parameter below still selects the league; the cookie only
      // remembers it, so a refusal or failure is logged and the page opens anyway.
      try {
        const result = await setActiveLeagueAction(leagueId);
        if (!result.ok) console.error(`[organizations] remember league refused league=${leagueId}`);
      } catch (thrown) {
        console.error(`[organizations] remember league failed league=${leagueId}:`, thrown);
      }
      router.push(`/league/admin?leagueId=${encodeURIComponent(leagueId)}`);
    });
  }

  function handleAddLeague(event: FormEvent): void {
    event.preventDefault();
    begin();
    startTransition(async () => {
      try {
        // On success the action redirects to the setup wizard and never returns.
        const result = await createOrganizationLeagueAction(orgSlug, {
          organizationId,
          name: leagueName,
          schedulesGames: newLeagueSchedulesGames,
        });
        if (result?.error) setError(result.error);
      } catch (thrown) {
        // A redirect from the action is navigation, not a failure.
        if (isRedirect(thrown)) return;
        logActionFailure('add league', organizationId, thrown);
        setError('Something went wrong. Please try again.');
      }
    });
  }

  function handleToggleSchedulesGames(leagueId: string, switchedLeagueName: string, schedulesGames: boolean): void {
    if (!confirmSchedulesGamesChange(schedulesGames, switchedLeagueName)) return;
    begin();
    startTransition(async () => {
      try {
        const result = await setOrganizationLeagueSchedulesGamesAction(orgSlug, { leagueId, schedulesGames });
        if (result.error) setError(result.error);
      } catch (thrown) {
        logActionFailure('set schedules games', organizationId, thrown);
        setError('Something went wrong. Please try again.');
      }
    });
  }

  function handleAddAdmin(event: FormEvent): void {
    event.preventDefault();
    begin();
    startTransition(async () => {
      try {
        const result = await addOrganizationAdminAction(orgSlug, {
          organizationId,
          email: adminEmail,
          firstName: adminFirstName,
          lastName: adminLastName,
        });
        if (result.error) {
          setError(result.error);
          return;
        }
        setNotice(result.invited ? 'Invitation sent.' : 'Admin added.');
        setAdminEmail('');
        setAdminFirstName('');
        setAdminLastName('');
      } catch (thrown) {
        logActionFailure('add admin', organizationId, thrown);
        setError('Something went wrong. Please try again.');
      }
    });
  }

  function handleRemoveAdmin(staffId: string, adminName: string): void {
    if (!confirm(`Remove ${adminName} as an organization admin?`)) return;
    begin();
    startTransition(async () => {
      try {
        const result = await removeOrganizationAdminAction(orgSlug, { organizationId, staffId });
        if (result.error) setError(result.error);
      } catch (thrown) {
        logActionFailure('remove admin', organizationId, thrown);
        setError('Something went wrong. Please try again.');
      }
    });
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-gray-900">{organization.name}</h1>
        {/* An automatic (one-league) organization has no home page, so without Billing no links. */}
        {(showBilling || !organization.autoCreated) && (
          <div className="flex flex-wrap gap-4 text-sm font-semibold">
            {showBilling && (
              <Link href={`/organization/${encodeURIComponent(orgSlug)}/billing`} className="text-brand-700 hover:underline">
                Billing
              </Link>
            )}
            {!organization.autoCreated && (
              <>
                <Link href={`/organization/${encodeURIComponent(orgSlug)}/home`} className="text-brand-700 hover:underline">
                  Home page
                </Link>
                <Link href={`/organization/${encodeURIComponent(orgSlug)}/home/announcements`} className="text-brand-700 hover:underline">
                  Announcements &amp; sponsors
                </Link>
                <a href={`/o/${encodeURIComponent(orgSlug)}`} className="text-brand-700 hover:underline">
                  View public page →
                </a>
              </>
            )}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="bg-green-50 border border-green-200 rounded-lg px-4 py-3 text-sm text-green-700">
          {notice}
        </div>
      )}

      <section className={CARD}>
        <div className={CARD_HEADER}>
          <h2 className="font-semibold text-gray-900">Organization</h2>
        </div>
        <form onSubmit={handleSave} className="p-6 space-y-4">
          <div>
            <label htmlFor="org-name" className={LABEL}>Name</label>
            <input id="org-name" value={name} onChange={(e) => setName(e.target.value)} required className={INPUT} />
          </div>
          <div>
            <label htmlFor="org-state" className={LABEL}>State</label>
            <input
              id="org-state"
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
              maxLength={2}
              placeholder="e.g. TX"
              className={INPUT}
            />
          </div>
          <div>
            <label htmlFor="org-logo" className={LABEL}>Logo URL</label>
            <input
              id="org-logo"
              type="url"
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              placeholder="https://"
              className={INPUT}
            />
          </div>
          <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>Save</button>
        </form>
      </section>

      <section className={CARD}>
        <div className={CARD_HEADER}>
          <h2 className="font-semibold text-gray-900">Leagues</h2>
          <p className="text-xs text-gray-500">Schedules games: {SCHEDULES_GAMES_TRADE_OFF}</p>
        </div>
        <div className="p-6 space-y-4">
          {leagues.length === 0 ? (
            <p className="text-sm text-gray-400">No leagues yet.</p>
          ) : (
            <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
              {leagues.map((league) => (
                <li key={league.id} className="flex items-center justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">{league.name}</p>
                    <p className="text-xs text-gray-500">
                      {leagueTypeLabel(league.leagueType)}
                      {league.currentSeason ? ` · ${league.currentSeason}` : ''}
                      {` · ${league.teamCount} ${league.teamCount === 1 ? 'team' : 'teams'}`}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-gray-700 shrink-0">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={league.schedulesGames}
                      disabled={isPending}
                      onChange={(e) => handleToggleSchedulesGames(league.id, league.name, e.target.checked)}
                      className="h-4 w-4 rounded border-gray-300 text-brand-700 focus:ring-brand-500"
                    />
                    <span>Schedules games</span>
                  </label>
                  {league.setupCompleted ? (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleOpenLeague(league.id)}
                      className="text-sm font-medium text-brand-700 hover:text-brand-800 disabled:opacity-50"
                    >
                      Open
                    </button>
                  ) : (
                    <Link
                      href={`/league/setup?leagueId=${encodeURIComponent(league.id)}`}
                      className="text-sm font-medium text-brand-700 hover:text-brand-800"
                    >
                      Finish setup
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={handleAddLeague} className="flex items-end gap-3">
            <div className="flex-1">
              <label htmlFor="new-league-name" className={LABEL}>New league name</label>
              <input
                id="new-league-name"
                value={leagueName}
                onChange={(e) => setLeagueName(e.target.value)}
                required
                className={INPUT}
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-700 pb-2">
              <input
                type="checkbox"
                role="switch"
                checked={newLeagueSchedulesGames}
                onChange={(e) => setNewLeagueSchedulesGames(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-brand-700 focus:ring-brand-500"
              />
              <span>Schedules games</span>
            </label>
            <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>Add league</button>
          </form>
        </div>
      </section>

      <section className={CARD}>
        <div className={CARD_HEADER}>
          <h2 className="font-semibold text-gray-900">Fields</h2>
          <p className="text-xs text-gray-500">Shared with every league in {organization.name}</p>
        </div>
        <div className="p-6">
          {fieldsLeagueId ? (
            <FieldList
              fields={fields}
              canEdit
              onCreate={(values) => createOrganizationFieldAction(orgSlug, { leagueId: fieldsLeagueId, ...values })}
              onUpdate={(fieldId, values) =>
                updateOrganizationFieldAction(orgSlug, { leagueId: fieldsLeagueId, fieldId, ...values })
              }
              onDeactivate={(fieldId) => deactivateOrganizationFieldAction(orgSlug, { leagueId: fieldsLeagueId, fieldId })}
            />
          ) : (
            <p className="text-sm text-gray-400">Add a league to manage fields.</p>
          )}
        </div>
      </section>

      <section className={CARD}>
        <div className={CARD_HEADER}>
          <h2 className="font-semibold text-gray-900">Organization admins</h2>
        </div>
        <div className="p-6 space-y-4">
          <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
            {admins.map((admin) => (
              <li key={admin.staffId} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900 truncate">{admin.name}</p>
                  {admin.email && <p className="text-xs text-gray-500 truncate">{admin.email}</p>}
                </div>
                {!admin.isSelf && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleRemoveAdmin(admin.staffId, admin.name)}
                    className="text-xs text-red-600 hover:text-red-800 disabled:opacity-50"
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form onSubmit={handleAddAdmin} className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="admin-first" className={LABEL}>First name</label>
              <input id="admin-first" value={adminFirstName} onChange={(e) => setAdminFirstName(e.target.value)} required className={INPUT} />
            </div>
            <div>
              <label htmlFor="admin-last" className={LABEL}>Last name</label>
              <input id="admin-last" value={adminLastName} onChange={(e) => setAdminLastName(e.target.value)} required className={INPUT} />
            </div>
            <div>
              <label htmlFor="admin-email" className={LABEL}>Email</label>
              <input id="admin-email" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} required className={INPUT} />
            </div>
            <div className="sm:col-span-3">
              <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>Add admin</button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}

/** Logs a rejected action call; the user sees only the generic message. */
function logActionFailure(operation: string, organizationId: string, thrown: unknown): void {
  console.error(`[organizations] ${operation} failed organization=${organizationId}:`, thrown);
}

/** Next's `redirect()` surfaces to a client caller as a thrown NEXT_REDIRECT error. */
function isRedirect(thrown: unknown): boolean {
  const digest = (thrown as { digest?: unknown } | null)?.digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
}
