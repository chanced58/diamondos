/**
 * @jest-environment node
 */
import path from 'path';

// expo-router 55 renders through @radix-ui/react-slot 1.5, which imports
// `@radix-ui/utils/react`: a subpath that package only publishes through its
// package.json `exports`. With package exports off, Metro can't resolve it and
// every release bundle fails, so the config must leave Expo's default (on).
describe('metro.config.js', () => {
  it('should let Metro resolve package exports', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const config = require(path.join(__dirname, '../../metro.config.js'));

    expect(config.resolver.unstable_enablePackageExports).not.toBe(false);
  });
});
