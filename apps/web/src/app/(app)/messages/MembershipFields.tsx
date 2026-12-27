'use client';

import type { JSX } from 'react';
import { CHANNEL_MEMBERSHIP_OPTIONS, TEAM_ROLE_LABELS, type ChannelMembership, type ChannelPerson } from '@baseball/shared';

/** Whole team or Chosen people, for the New channel and Edit channel forms. */
export function MembershipChoice({
  value,
  onChange,
}: {
  value: ChannelMembership;
  onChange: (value: ChannelMembership) => void;
}): JSX.Element {
  return (
    <fieldset>
      <legend className="block text-sm font-medium text-gray-700 mb-1">Who joins</legend>
      <div className="space-y-2">
        {CHANNEL_MEMBERSHIP_OPTIONS.map((option) => (
          <label key={option.value} className="flex items-start gap-2 text-sm text-gray-900">
            <input
              type="radio"
              name="membership"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">{option.label}</span>
              <span className="block text-gray-500">{option.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Tick people from the team. The ticks also submit with a form, as `memberIds`. */
export function PeoplePicker({
  people,
  selected,
  onChange,
}: {
  people: ChannelPerson[];
  selected: string[];
  onChange: (userIds: string[]) => void;
}): JSX.Element {
  if (people.length === 0) return <p className="text-sm text-gray-500">No one else on the team to add yet.</p>;
  const toggle = (userId: string) =>
    onChange(selected.includes(userId) ? selected.filter((id) => id !== userId) : [...selected, userId]);
  return (
    <ul className="max-h-72 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-lg">
      {people.map((person) => (
        <li key={person.userId}>
          <label className="flex items-center gap-3 px-3 py-2 text-sm text-gray-900">
            <input
              type="checkbox"
              name="memberIds"
              value={person.userId}
              checked={selected.includes(person.userId)}
              onChange={() => toggle(person.userId)}
            />
            <span className="flex-1">{personName(person)}</span>
            <span className="text-xs text-gray-500">{roleLabel(person.role)}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

export function personName(person: Pick<ChannelPerson, 'firstName' | 'lastName'>): string {
  return `${person.firstName} ${person.lastName}`.trim() || 'No name yet';
}

export function roleLabel(role: string | null): string {
  if (!role) return '';
  return (TEAM_ROLE_LABELS as Record<string, string>)[role] ?? role;
}
