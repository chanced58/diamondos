import { installAndroidWatermelonJsi } from '../android-jsi';

describe('installAndroidWatermelonJsi', () => {
  it('should do nothing on iOS, which installs JSI itself', () => {
    const install = jest.fn();

    const installed = installAndroidWatermelonJsi('ios', { WMDatabaseJSIBridge: { install } }, {});

    expect(installed).toBe(false);
    expect(install).not.toHaveBeenCalled();
  });

  it('should report JSI available without installing again when the bindings exist', () => {
    const install = jest.fn();
    const runtime = { nativeWatermelonCreateAdapter: () => undefined };

    const installed = installAndroidWatermelonJsi('android', { WMDatabaseJSIBridge: { install } }, runtime);

    expect(installed).toBe(true);
    expect(install).not.toHaveBeenCalled();
  });

  it('should install the bindings on Android through the native module', () => {
    const runtime: { nativeWatermelonCreateAdapter?: unknown } = {};
    const install = jest.fn(() => {
      runtime.nativeWatermelonCreateAdapter = () => undefined;
      return true;
    });

    const installed = installAndroidWatermelonJsi('android', { WMDatabaseJSIBridge: { install } }, runtime);

    expect(install).toHaveBeenCalledTimes(1);
    expect(installed).toBe(true);
  });

  it('should report false when an older native build has no installer module', () => {
    expect(installAndroidWatermelonJsi('android', {}, {})).toBe(false);
  });

  it('should report false when the module ran but installed no bindings', () => {
    const install = jest.fn(() => false);

    expect(installAndroidWatermelonJsi('android', { WMDatabaseJSIBridge: { install } }, {})).toBe(false);
  });

  it('should log and report false when the install throws', () => {
    const error = new Error('no runtime');
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const install = jest.fn(() => {
      throw error;
    });

    const installed = installAndroidWatermelonJsi('android', { WMDatabaseJSIBridge: { install } }, {});

    expect(installed).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      'WatermelonDB JSI install failed; using the asynchronous adapter',
      error,
    );
    consoleError.mockRestore();
  });
});
