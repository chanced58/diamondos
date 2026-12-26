import { visibleHomeLeagues } from '../leagues';

const league = (id: string, name: string, overrides: Partial<Parameters<typeof visibleHomeLeagues>[0][number]> = {}) => ({
  id,
  name,
  slug: `${id}-slug`,
  setup_completed_at: '2026-01-01T00:00:00Z',
  logo_url: null,
  current_season: 'Spring 2027',
  visibility: 'public',
  ...overrides,
});

describe('visibleHomeLeagues', () => {
  it('should sort the shown leagues by name with their links and season', () => {
    const result = visibleHomeLeagues([league('b', 'Senior League'), league('a', 'Adult League', { logo_url: 'https://cdn.test/a.png' })], new Set());
    expect(result).toEqual([
      { id: 'a', name: 'Adult League', slug: 'a-slug', logoUrl: 'https://cdn.test/a.png', currentSeason: 'Spring 2027', visibility: 'public', teams: null },
      { id: 'b', name: 'Senior League', slug: 'b-slug', logoUrl: null, currentSeason: 'Spring 2027', visibility: 'public', teams: null },
    ]);
  });

  it('should drop hidden leagues, leagues without a page and leagues not set up', () => {
    const result = visibleHomeLeagues(
      [
        league('hidden', 'Hidden'),
        league('noslug', 'No Slug', { slug: null }),
        league('setup', 'Not Set Up', { setup_completed_at: null }),
        league('shown', 'Shown'),
      ],
      new Set(['hidden']),
    );
    expect(result.map((item) => item.id)).toEqual(['shown']);
  });

  it('should give nothing when every league is left out', () => {
    expect(visibleHomeLeagues([league('a', 'A')], new Set(['a']))).toEqual([]);
  });
});
