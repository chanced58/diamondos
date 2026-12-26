import type { JSX } from 'react';
import { formatUtcTimestamp } from '@/lib/format-utc-timestamp';
import { describeJobResult } from '@/lib/services/errors/job-result';
import type { JobHealth } from '@/lib/services/errors/load-job-health';

/** Jobs the database calls as things happen, not on a schedule. */
const CALLED_JOBS = new Set(['pitch-count-calculator', 'message-notifications']);

function jobActivity(job: JobHealth): string {
  if (!CALLED_JOBS.has(job.job)) return '';
  return `${job.calls24h} calls, ${job.failures24h} failed in 24h`;
}

/** The background jobs' health, on the Errors and Status pages. */
export function JobsTable({ jobs }: { jobs: JobHealth[] }): JSX.Element {
  return (
    <>
      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Jobs</h2>
      {jobs.length === 0 ? (
        <p className="text-gray-500 mb-8">Job health is unavailable.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto mb-8">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200">
                <th className="px-4 py-2 font-medium">Job</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Last run</th>
                <th className="px-4 py-2 font-medium">Last result</th>
                <th className="px-4 py-2 font-medium">Last success</th>
                <th className="px-4 py-2 font-medium">Last 24h</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.job} className="border-b border-gray-100">
                  <td className="px-4 py-2 text-gray-900">{job.job}</td>
                  <td className="px-4 py-2 text-gray-700">
                    {job.enabled === null ? 'Missing' : job.enabled ? 'On' : 'Off'}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-gray-700">
                    {formatUtcTimestamp(job.lastRunAt)}
                  </td>
                  <td
                    className={`px-4 py-2 ${job.lastOk === false ? 'text-red-700' : 'text-gray-700'}`}
                  >
                    {describeJobResult(job)}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-gray-700">
                    {formatUtcTimestamp(job.lastSuccessAt)}
                  </td>
                  <td className="px-4 py-2 text-gray-700">{jobActivity(job) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
