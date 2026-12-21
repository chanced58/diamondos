import type { JSX } from 'react';

/** How a coach gets a downloaded file into MaxPreps, and what the file can't carry. */
export function UploadSteps(): JSX.Element {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5">
      <h2 className="font-semibold text-gray-900 mb-3">Upload it to MaxPreps</h2>
      <ol className="list-decimal pl-5 space-y-1.5 text-sm text-gray-700">
        <li>Sign in to MaxPreps with your Coach Admin account and open your team&apos;s Schedule.</li>
        <li>Open the game&apos;s stat entry page, enter the final score and choose Save &amp; Import Stats.</li>
        <li>Choose the game&apos;s import.txt file and select Import.</li>
        <li>Select Calculate Team Totals, then Publish &amp; Continue.</li>
      </ol>
      <h3 className="font-medium text-gray-900 text-sm mt-4 mb-2">Before you upload</h3>
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-gray-600">
        <li>The file must be named import.txt. If your browser saved it as &ldquo;import (1).txt&rdquo;, rename it first.</li>
        <li>Jersey numbers must match your MaxPreps roster exactly. MaxPreps treats 02 and 2 as different numbers.</li>
        <li>Wins, losses and saves aren&apos;t in the file. Add them on MaxPreps.</li>
        <li>MaxPreps covers high school teams only.</li>
      </ul>
    </section>
  );
}
