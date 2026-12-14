/**
 * @jest-environment node
 */
import path from 'path';

// @babel/core ships no types and apps/mobile has no @types/babel__core.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { transformSync } = require('@babel/core') as {
  transformSync: (code: string, options: Record<string, unknown>) => { code?: string | null } | null;
};

/**
 * WatermelonDB models declare decorated fields with TypeScript's definite
 * assignment (`@field('x') x!: string`). From SDK 56 babel-preset-expo applies
 * legacy decorators itself, after its TypeScript override strips the `!`; a
 * decorators plugin of our own runs earlier and fails on those fields.
 */
const mobileRoot = path.resolve(__dirname, '../..');

it('should compile a WatermelonDB model with decorated definite fields', () => {
  const source = [
    "import { Model } from '@nozbe/watermelondb';",
    "import { field } from '@nozbe/watermelondb/decorators';",
    'export class Sample extends Model {',
    "  static table = 'samples';",
    "  @field('name') name!: string;",
    '}',
  ].join('\n');

  const result = transformSync(source, {
    cwd: mobileRoot,
    root: mobileRoot,
    filename: path.join(mobileRoot, 'src/db/models/Sample.ts'),
    configFile: path.join(mobileRoot, 'babel.config.js'),
    // The caller production builds use: Hermes picks babel-preset-expo's Hermes profile.
    caller: { name: 'metro', platform: 'ios', engine: 'hermes' },
  });

  expect(result?.code).toContain('_initializerDefineProperty');
});
