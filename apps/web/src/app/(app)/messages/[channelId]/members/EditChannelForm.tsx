'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { CHANNEL_WHOLE_TEAM_CONFIRM, type ChannelMembersResponse, type UpdateChannelInput } from '@baseball/shared';
import { MembershipChoice } from '../../MembershipFields';

const inputClass =
  'w-full border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent';

export type ChannelChanges = Omit<UpdateChannelInput, 'channelId'>;

export function EditChannelForm({
  channel: current,
  pending,
  onSave,
  onCancel,
}: {
  channel: Pick<ChannelMembersResponse, 'name' | 'description' | 'membership'>;
  pending: boolean;
  onSave: (changes: ChannelChanges) => void;
  onCancel: () => void;
}): JSX.Element {
  // What the form opened with: a refresh meanwhile must not read as this coach's edit.
  const [channel] = useState(current);
  const [name, setName] = useState(channel.name);
  const [description, setDescription] = useState(channel.description ?? '');
  const [membership, setMembership] = useState(channel.membership);

  function save() {
    // Only what this coach changed, so another's edit made meanwhile stands.
    const changes: ChannelChanges = {};
    if (name.trim() !== channel.name) changes.name = name.trim();
    if (description.trim() !== (channel.description ?? '')) changes.description = description.trim();
    if (membership !== channel.membership) changes.membership = membership;
    if (Object.keys(changes).length === 0) return onCancel();
    if (changes.membership === 'everyone' && !window.confirm(CHANNEL_WHOLE_TEAM_CONFIRM)) return;
    onSave(changes);
  }

  return (
    <form
      className="space-y-5 bg-white rounded-xl border border-gray-200 p-6"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div>
        <label htmlFor="channel-name" className="block text-sm font-medium text-gray-700 mb-1">Channel name</label>
        <input id="channel-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
      </div>
      <div>
        <label htmlFor="channel-description" className="block text-sm font-medium text-gray-700 mb-1">Description</label>
        <input id="channel-description" className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
      </div>
      <MembershipChoice value={membership} onChange={setMembership} />
      <div className="flex gap-3">
        <button type="submit" disabled={pending} className="bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50">
          {pending ? 'Saving...' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-gray-600 px-4 py-2">Cancel</button>
      </div>
    </form>
  );
}
