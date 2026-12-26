import type { JSX } from 'react';

/** How a coach gets a downloaded file into MaxPreps, and what the file can't carry. */
export function UploadSteps(): JSX.Element {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-5">
      <h2 className="font-semibold text-gray-900 mb-3">Upload it to MaxPreps</h2>
      <ol className="list-decimal pl-5 space-y-1.5 text-sm text-gray-700">
        <li>
          On a computer, sign in to MaxPreps with your Coach Admin account, open your team&apos;s admin page and select
          Schedule. The import isn&apos;t on the public game page, and it doesn&apos;t work on a tablet.
        </li>
        <li>Select the pencil icon on the game&apos;s row, then Enter Stats.</li>
        <li>Select Import Stats. If MaxPreps asks for the final score first, enter it and choose Save &amp; Import Stats.</li>
        <li>Choose the game&apos;s import.txt file and select Import.</li>
        <li>
          Check the numbers. MaxPreps may not show a success message. If it offers Calculate Team Totals and Publish
          &amp; Continue, select both; otherwise the import is already saved.
        </li>
      </ol>
      <h3 className="font-medium text-gray-900 text-sm mt-4 mb-2">Before you upload</h3>
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-gray-600">
        <li>
          Importing replaces everything MaxPreps has for that game on each player in the file, including stats the file
          doesn&apos;t have, and clears the team total adjustments. MaxPreps may show the change to the public right away.
        </li>
        <li>The file must be named import.txt. If your browser saved it as &ldquo;import (1).txt&rdquo;, rename it first.</li>
        <li>Jersey numbers must match your MaxPreps roster exactly. MaxPreps treats 02 and 2 as different numbers.</li>
        <li>Wins, losses and saves aren&apos;t in the file. Add them on MaxPreps after you import, not before.</li>
        <li>MaxPreps covers high school teams only.</li>
      </ul>
    </section>
  );
}
