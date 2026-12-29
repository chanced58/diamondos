// eslint-disable-next-line @typescript-eslint/no-var-requires
const buildAppConfig = require('../../app.config');

// eslint-disable-next-line @typescript-eslint/no-var-requires
const nativeRuntime = require('../../native-runtime.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runtimeVersionOf } = require('../../runtime-version');

const runtimeVersion = runtimeVersionOf(nativeRuntime);
const STATIC_CONFIG = { name: 'InningLink', android: { package: 'com.baseballcoachesapp' } };

describe('app.config', () => {
  const original = process.env.GOOGLE_SERVICES_JSON;

  afterEach(() => {
    if (original === undefined) delete process.env.GOOGLE_SERVICES_JSON;
    else process.env.GOOGLE_SERVICES_JSON = original;
  });

  it('points Android at the Firebase config file, keeping the rest of the config', () => {
    process.env.GOOGLE_SERVICES_JSON = '/tmp/google-services.json';

    expect(buildAppConfig({ config: STATIC_CONFIG })).toEqual({
      name: 'InningLink',
      runtimeVersion,
      android: {
        package: 'com.baseballcoachesapp',
        googleServicesFile: '/tmp/google-services.json',
      },
    });
  });

  it('adds only the runtime version when the file is not set or blank', () => {
    delete process.env.GOOGLE_SERVICES_JSON;
    expect(buildAppConfig({ config: STATIC_CONFIG })).toEqual({ ...STATIC_CONFIG, runtimeVersion });

    process.env.GOOGLE_SERVICES_JSON = ' ';
    expect(buildAppConfig({ config: STATIC_CONFIG })).toEqual({ ...STATIC_CONFIG, runtimeVersion });
  });
});
