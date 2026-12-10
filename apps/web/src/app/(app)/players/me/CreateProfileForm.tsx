'use client';
import type { JSX } from 'react';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createPlayerProfileAction } from './actions';

interface Props {
  suggestedHandle: string;
  includedWith: string | null;
  /** The owner's login when a parent creates the profile; omitted when the player creates their own. */
  ownerUserId?: string;
}

/** Shown to a Player Pro user with no recruiting profile yet (or their parent): pick a handle, start private. */
export function CreateProfileForm({ suggestedHandle, includedWith, ownerUserId }: Props): JSX.Element {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit(formData: FormData): void {
    setError(null);
    startTransition(() => {
      createPlayerProfileAction(formData)
        .then((result) => {
          if ('error' in result) {
            setError(result.error);
            return;
          }
          router.refresh();
        })
        .catch((thrown: unknown) => {
          console.error('[players-me] create profile failed:', thrown);
          setError('Could not create your profile. Please try again.');
        });
    });
  }

  return (
    <div className="p-8 max-w-xl mx-auto">
      <form action={submit} className="bg-white border border-gray-200 rounded-xl p-8 space-y-4">
        <div>
          <h1 className="text-xl font-bold text-gray-900">
            {ownerUserId ? 'Create a recruiting profile' : 'Create your recruiting profile'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {includedWith ? `Player Pro is included with ${includedWith}. ` : ''}
            {ownerUserId
              ? 'Pick the handle for the profile link. It starts private; you choose when to publish it.'
              : 'Pick the handle for your profile link. It starts private; you choose when to publish it.'}
          </p>
        </div>
        {ownerUserId && <input type="hidden" name="ownerUserId" value={ownerUserId} />}
        <div>
          <label htmlFor="profile-handle" className="block text-xs font-medium text-gray-500 mb-1">
            Handle
          </label>
          <div className="flex items-center gap-1 text-sm">
            <span className="text-gray-500">/p/</span>
            <input
              id="profile-handle"
              name="handle"
              required
              minLength={3}
              maxLength={32}
              defaultValue={suggestedHandle}
              className="flex-1 border border-gray-300 rounded-lg px-3 py-2"
            />
          </div>
          <p className="text-xs text-gray-500 mt-1">3–32 lowercase letters, numbers, hyphens or underscores.</p>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button
          type="submit"
          disabled={isPending}
          className="text-sm font-semibold px-4 py-2 rounded-lg bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-50"
        >
          {isPending ? 'Creating…' : ownerUserId ? 'Create profile' : 'Create my profile'}
        </button>
      </form>
    </div>
  );
}
