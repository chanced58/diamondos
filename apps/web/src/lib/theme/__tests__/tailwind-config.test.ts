import { LEAGUE_COLOR_SCHEME_KEYS } from '@baseball/shared';
import config from '../../../../tailwind.config';

describe('tailwind.config darkMode', () => {
  it('ties `dark:` variants to <html data-theme="dark">, not the OS preference', () => {
    expect(config.darkMode).toEqual(['selector', '[data-theme="dark"]']);
  });
});

describe('Tailwind league color schemes', () => {
  it('keeps every saved league scheme class in the production CSS', () => {
    expect(config.safelist).toEqual(expect.arrayContaining(LEAGUE_COLOR_SCHEME_KEYS.map((key) => `league-scheme-${key}`)));
  });
});
