'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import {
  CHANNEL_ADD_NOTE,
  CHANNEL_MEMBERSHIP_OPTIONS,
  channelRemoveConfirm,
  type ChannelMembersResponse,
  type ManagedChannelMember,
} from '@baseball/shared';
import { PeoplePicker, personName, roleLabel } from '../../MembershipFields';
import { EditChannelForm } from './EditChannelForm';
import { addChannelMembersAction, removeChannelMemberAction, updateChannelAction } from './member-actions';

const secondaryButton = 'text-sm font-medium text-gray-700 border border-gray-300 rounded-lg px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50';

/** A channel's people, for its coaches: add, remove, and edit the channel. */
export function ChannelMembersClient({ data }: { data: ChannelMembersResponse }): JSX.Element {
  const [panel, setPanel] = useState<'add' | 'edit' | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(change: () => Promise<string | null>) {
    setPending(true);
    setError(null);
    try {
      const refusal = await change();
      setError(refusal);
      if (refusal === null) {
        setPanel(null);
        setPicked([]);
      }
    } catch {
      setError('Something went wrong. Please try again.');
    } finally {
      setPending(false);
    }
  }

  function remove(member: ManagedChannelMember) {
    if (!window.confirm(channelRemoveConfirm(personName(member), data.name))) return;
    void run(() => removeChannelMemberAction(data.channelId, member.userId));
  }

  // Someone picked may have been added by another coach since.
  const adding = picked.filter((id) => data.candidates.some((person) => person.userId === id));
  const membershipLabel = CHANNEL_MEMBERSHIP_OPTIONS.find((option) => option.value === data.membership)?.label;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-gray-500">
          {membershipLabel} · {data.members.length} {data.members.length === 1 ? 'member' : 'members'}
        </p>
        <button type="button" className={secondaryButton} disabled={pending} onClick={() => setPanel(panel === 'add' ? null : 'add')}>Add people</button>
        <button type="button" className={secondaryButton} disabled={pending} onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>Edit channel</button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
      )}

      {panel === 'add' && (
        <div className="space-y-3 bg-white rounded-xl border border-gray-200 p-6">
          <p className="text-sm text-gray-500">{CHANNEL_ADD_NOTE}</p>
          <PeoplePicker people={data.candidates} selected={adding} onChange={setPicked} />
          <button
            type="button"
            disabled={pending || adding.length === 0}
            onClick={() => void run(() => addChannelMembersAction(data.channelId, adding))}
            className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50"
          >
            {pending ? 'Adding...' : `Add ${adding.length} ${adding.length === 1 ? 'person' : 'people'}`}
          </button>
        </div>
      )}

      {panel === 'edit' && (
        <EditChannelForm
          channel={data}
          pending={pending}
          onCancel={() => setPanel(null)}
          onSave={(changes) => void run(() => updateChannelAction(data.channelId, changes))}
        />
      )}

      <ul className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
        {data.members.map((member) => (
          <li key={member.userId} className="flex items-center gap-3 px-4 py-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-gray-900">{personName(member)}</p>
              {member.role && <p className="text-xs text-gray-500">{roleLabel(member.role)}</p>}
            </div>
            {member.canRemove ? (
              <button
                type="button"
                disabled={pending}
                aria-label={`Remove ${personName(member)}`}
                onClick={() => remove(member)}
                className="text-sm text-red-600 hover:text-red-700 disabled:opacity-50"
              >
                Remove
              </button>
            ) : (
              <span className="text-xs text-gray-500">{member.isPlatformAdmin ? 'Platform admin' : 'Always included'}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
