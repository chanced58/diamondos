import { toggleHardHit, type HardHitAnswer } from '@baseball/shared';

const ANSWERS = [
  { answer: true, label: 'Yes' },
  { answer: false, label: 'No' },
];

/** An optional Yes / No. Clicking the chosen answer again clears it. */
export function HardHitRow({
  value,
  onChange,
}: {
  value: HardHitAnswer;
  onChange: (next: HardHitAnswer) => void;
}) {
  return (
    <div role="group" aria-label="Hard hit ball?" className="flex items-center gap-2">
      <span className="text-xs font-medium text-gray-700">Hard hit ball?</span>
      {ANSWERS.map(({ answer, label }) => {
        const selected = value === answer;
        return (
          <button
            key={label}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(toggleHardHit(value, answer))}
            className={`px-3 py-1 text-xs font-medium rounded-lg border transition-colors ${
              selected
                ? 'bg-brand-700 border-brand-700 text-white'
                : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
