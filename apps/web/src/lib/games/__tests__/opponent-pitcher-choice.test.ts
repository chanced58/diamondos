import { readFileSync } from 'fs';
import { join } from 'path';

const webSrc = join(__dirname, '..', '..', '..');
const read = (relative: string) => readFileSync(join(webSrc, relative), 'utf8');

/**
 * The start forms are client components. The server helper
 * (`opponent-starting-pitcher.ts`) reaches `server-only` modules through the
 * opponent-lineup and games services, which fail the Next build once a client
 * bundle imports them, so the forms take what they share from the client-safe
 * `opponent-pitcher-choice.ts` only.
 */
describe('opponent pitcher choice module boundary', () => {
  it('should keep the shared module free of imports', () => {
    expect(read('lib/games/opponent-pitcher-choice.ts')).not.toMatch(/^\s*import\s/m);
  });

  it.each([
    'components/game/OpponentPitcherFields.tsx',
    'app/(app)/games/[gameId]/StartGameForm.tsx',
    'app/(app)/league/admin/games/LeagueGamesClient.tsx',
  ])('should keep %s off the server helper', (file) => {
    expect(read(file)).not.toContain('@/lib/games/opponent-starting-pitcher');
  });
});
