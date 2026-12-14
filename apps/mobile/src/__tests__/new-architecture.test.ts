import fs from 'fs';
import path from 'path';

const mobileRoot = path.resolve(__dirname, '../..');
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

function hasKeyAnywhere(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((item) => hasKeyAnywhere(item, key));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => k === key || hasKeyAnywhere(v, key));
  }
  return false;
}

describe('New Architecture', () => {
  it('should not opt out of the New Architecture', () => {
    const appJson = readJson(path.join(mobileRoot, 'app.json'));
    expect(hasKeyAnywhere(appJson, 'newArchEnabled')).toBe(false);
    const buildProperties = (appJson.expo.plugins as unknown[]).find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties',
    ) as [string, Record<string, unknown>] | undefined;
    expect(buildProperties).toBeDefined();
    expect(hasKeyAnywhere(buildProperties?.[1], 'newArchEnabled')).toBe(false);
  });

  it('should let expo install manage react-native-reanimated', () => {
    const pkg = readJson(path.join(mobileRoot, 'package.json'));
    const exclude: string[] = pkg.expo?.install?.exclude ?? [];
    expect(exclude).not.toContain('react-native-reanimated');
  });

  it('should use Reanimated 4 in the app and @baseball/ui', () => {
    const files = [
      path.join(mobileRoot, 'package.json'),
      path.join(mobileRoot, '../../packages/ui/package.json'),
    ];
    for (const file of files) {
      const pkg = readJson(file);
      const range: string =
        pkg.dependencies?.['react-native-reanimated'] ??
        pkg.devDependencies?.['react-native-reanimated'];
      expect(range.replace(/^[^\d]*/, '').split('.')[0]).toBe('4');
    }
  });
});
