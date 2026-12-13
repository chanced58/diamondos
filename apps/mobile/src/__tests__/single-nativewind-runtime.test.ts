import fs from 'fs';
import path from 'path';

// NativeWind keeps its style registry in react-native-css-interop. Components
// from @baseball/ui are compiled with that package's own NativeWind, so if pnpm
// resolves it to a different copy than the app's (different peer versions, such
// as Reanimated 4 instead of the app's 3), the shared components render
// unstyled and the two runtimes trip React's "Cannot update a component while
// rendering a different component" error.
function cssInteropFrom(packageDir: string): string {
  const nativewind = fs.realpathSync(require.resolve('nativewind/package.json', { paths: [packageDir] }));
  return fs.realpathSync(
    require.resolve('react-native-css-interop/package.json', { paths: [path.dirname(nativewind)] }),
  );
}

describe('NativeWind runtime', () => {
  it('should resolve one react-native-css-interop copy for the app and @baseball/ui', () => {
    const app = path.resolve(__dirname, '../..');
    const ui = path.resolve(__dirname, '../../../../packages/ui');

    expect(cssInteropFrom(ui)).toBe(cssInteropFrom(app));
  });
});
