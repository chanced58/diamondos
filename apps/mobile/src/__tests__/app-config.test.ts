// eslint-disable-next-line @typescript-eslint/no-var-requires
const buildAppConfig = require('../../app.config');

const STATIC_CONFIG = { name: 'DiamondOS', android: { package: 'com.baseballcoachesapp' } };

describe('app.config', () => {
  const original = process.env.GOOGLE_SERVICES_JSON;

  afterEach(() => {
    if (original === undefined) delete process.env.GOOGLE_SERVICES_JSON;
    else process.env.GOOGLE_SERVICES_JSON = original;
  });

  it('points Android at the Firebase config file, keeping the rest of the config', () => {
    process.env.GOOGLE_SERVICES_JSON = '/tmp/google-services.json';

    expect(buildAppConfig({ config: STATIC_CONFIG })).toEqual({
      name: 'DiamondOS',
      android: {
        package: 'com.baseballcoachesapp',
        googleServicesFile: '/tmp/google-services.json',
      },
    });
  });

  it('leaves the config unchanged when the file is not set or blank', () => {
    delete process.env.GOOGLE_SERVICES_JSON;
    expect(buildAppConfig({ config: STATIC_CONFIG })).toEqual(STATIC_CONFIG);

    process.env.GOOGLE_SERVICES_JSON = ' ';
    expect(buildAppConfig({ config: STATIC_CONFIG })).toEqual(STATIC_CONFIG);
  });
});
