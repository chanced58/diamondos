/** @jest-environment jsdom */
import { AI_PROVIDER_NAMES } from '@baseball/shared';
import { confirmAiSharing } from '../confirm-sharing';

afterEach(() => {
  jest.restoreAllMocks();
});

it.each([
  ['plan', 'your prompt'],
  ['summary', 'coach-only'],
  ['scouting', 'pitch tendencies'],
  ['drills', 'training priorities'],
] as const)('should identify the provider and ask again for each %s request', (tool, data) => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(true).mockReturnValueOnce(false);
  expect(confirmAiSharing(tool)).toBe(true);
  expect(confirmAiSharing(tool)).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(AI_PROVIDER_NAMES).toContain('Anthropic (Claude)');
  for (const [notice] of confirm.mock.calls) {
    expect(notice).toContain('Anthropic (Claude)');
    expect(notice).toContain(data);
    if (tool === 'scouting') {
      expect(notice).toContain('all active primary and secondary pitchers on your team');
      expect(notice).toContain('batting side');
    }
    if (tool === 'summary') expect(notice).toContain('notes players wrote about themselves');
  }
});
