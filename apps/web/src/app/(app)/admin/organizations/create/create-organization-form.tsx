'use client';
import type { JSX } from 'react';

import { useFormState, useFormStatus } from 'react-dom';
import { createOrganizationAction } from '../actions';

const INPUT =
  'w-full border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500';

function SubmitButton(): JSX.Element {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="w-full bg-brand-700 text-white font-semibold py-2.5 rounded-lg hover:bg-brand-800 disabled:opacity-50 transition-colors"
    >
      {pending ? 'Creating...' : 'Create organization'}
    </button>
  );
}

export function CreateOrganizationForm(): JSX.Element {
  const [error, formAction] = useFormState(createOrganizationAction, null);

  return (
    <form action={formAction} className="space-y-5">
      <div>
        <label htmlFor="org-name" className="block text-sm font-medium text-gray-700 mb-1">
          Organization name <span className="text-red-500">*</span>
        </label>
        <input id="org-name" type="text" name="name" placeholder="Texas Youth Baseball" required className={INPUT} />
      </div>

      <div>
        <label htmlFor="org-state-code" className="block text-sm font-medium text-gray-700 mb-1">State</label>
        <input id="org-state-code" type="text" name="stateCode" placeholder="TX" maxLength={2} className={`${INPUT} w-24`} />
      </div>

      <div className="border-t border-gray-200 pt-5 mt-5">
        <h3 className="text-sm font-semibold text-gray-900 mb-1">Organization admin</h3>
        <p className="text-xs text-gray-500 mb-4">
          The person who runs the organization. They are invited if they have no account yet.
        </p>
        <div className="space-y-3">
          <div>
            <label htmlFor="org-admin-email" className="block text-sm font-medium text-gray-700 mb-1">
              Admin email <span className="text-red-500">*</span>
            </label>
            <input id="org-admin-email" type="email" name="adminEmail" placeholder="admin@organization.org" required className={INPUT} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="org-admin-first-name" className="block text-sm font-medium text-gray-700 mb-1">First name</label>
              <input id="org-admin-first-name" type="text" name="adminFirstName" placeholder="Jane" className={INPUT} />
            </div>
            <div>
              <label htmlFor="org-admin-last-name" className="block text-sm font-medium text-gray-700 mb-1">Last name</label>
              <input id="org-admin-last-name" type="text" name="adminLastName" placeholder="Doe" className={INPUT} />
            </div>
          </div>
        </div>
      </div>

      {error && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
      )}

      <SubmitButton />
    </form>
  );
}
