import { HANDLE_REGEX } from '@baseball/shared';
import { normalizePlayerHandle } from '../player-handle';

describe('normalizePlayerHandle', () => {
  it('should lowercase and drop characters a handle cannot hold', () => {
    expect(normalizePlayerHandle('  Jake Smith_22! ')).toBe('jakesmith_22');
  });

  it('should keep hyphens and underscores', () => {
    expect(normalizePlayerHandle('Jake-S_2027')).toBe('jake-s_2027');
  });

  it('should leave the length to the handle rule', () => {
    expect(HANDLE_REGEX.test(normalizePlayerHandle('Ab'))).toBe(false);
    expect(HANDLE_REGEX.test(normalizePlayerHandle('a'.repeat(33)))).toBe(false);
    expect(HANDLE_REGEX.test(normalizePlayerHandle('Jake-S'))).toBe(true);
  });
});
