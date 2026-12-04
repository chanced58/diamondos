import type { JSX } from 'react';
import { markInviteAcceptedAction } from '@/app/(app)/admin/leagues/actions';

export interface LeagueAdminLine {
  userId: string;
  name: string;
  /** `user_profiles.has_set_password`: false while the invite is pending. */
  hasSignedIn: boolean;
}

/** The league's active league admins, Active or Pending, with "Mark accepted" for a pending invite. */
export function LeagueAdmins({ admins }: { admins: LeagueAdminLine[] }): JSX.Element {
  return (
    <>
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">League admins</h2>
      {admins.length === 0 ? (
        <p className="text-gray-400 text-sm mb-8">No league admins.</p>
      ) : (
        <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100 mb-8">
          {admins.map((admin) => (
            <li key={admin.userId} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
              <span className="text-gray-900">{admin.name}</span>
              <span className="flex items-center gap-2">
                <span
                  className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                    admin.hasSignedIn ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {admin.hasSignedIn ? 'Active' : 'Pending'}
                </span>
                {!admin.hasSignedIn && (
                  <form action={markInviteAcceptedAction} className="inline">
                    <input type="hidden" name="adminUserId" value={admin.userId} />
                    <button type="submit" className="text-xs text-brand-700 hover:text-brand-800 hover:underline">
                      Mark accepted
                    </button>
                  </form>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
