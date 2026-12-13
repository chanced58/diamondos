/**
 * Installs WatermelonDB's JSI bindings on Android before the SQLite adapter is
 * created, through the native module `plugins/with-watermelondb-android-jsi.js`
 * adds. WatermelonDB 0.27's own Android path relies on a React Native hook removed
 * in 0.74, so without this the adapter falls back to the slower bridge. iOS
 * installs JSI itself.
 *
 * Returns whether the bindings are available. A build without the module (made
 * before the plugin existed) returns false, and WatermelonDB then warns and falls
 * back on its own.
 */
type JsiInstaller = { install?: () => boolean };
type WatermelonRuntime = { nativeWatermelonCreateAdapter?: unknown };

export function installAndroidWatermelonJsi(
  platformOS: string,
  nativeModules: Record<string, unknown>,
  runtime: WatermelonRuntime = globalThis as WatermelonRuntime,
): boolean {
  if (platformOS !== 'android') return false;
  if (runtime.nativeWatermelonCreateAdapter) return true;

  const installer = nativeModules.WMDatabaseJSIBridge as JsiInstaller | undefined;
  if (typeof installer?.install !== 'function') return false;

  try {
    installer.install();
  } catch (error) {
    console.error('WatermelonDB JSI install failed; using the asynchronous adapter', error);
    return false;
  }
  return Boolean(runtime.nativeWatermelonCreateAdapter);
}
