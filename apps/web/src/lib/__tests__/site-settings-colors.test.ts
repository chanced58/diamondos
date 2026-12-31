import { readFileSync } from 'fs';
import { join } from 'path';
import { DEFAULT_SITE_COLORS } from '../site-settings-colors';

const MIGRATION = readFileSync(
  join(__dirname, '../../../../../supabase/migrations/20270103000000_site_settings_inninglink_colors.sql'),
  'utf8',
);

describe('DEFAULT_SITE_COLORS', () => {
  it.each(Object.entries(DEFAULT_SITE_COLORS))('matches the site_settings default for %s', (column, color) => {
    expect(MIGRATION).toContain(`alter column ${column} set default '${color}'`);
  });
});
