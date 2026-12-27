// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertBuildEnv, REQUIRED_BUILD_ENV } = require('../../build-env');

const COMPLETE = {
  EXPO_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  EXPO_PUBLIC_API_BASE_URL: 'https://app.example.com',
};

describe('assertBuildEnv', () => {
  it('requires both Supabase variables and the web API base URL', () => {
    expect(REQUIRED_BUILD_ENV).toEqual([
      'EXPO_PUBLIC_SUPABASE_URL',
      'EXPO_PUBLIC_SUPABASE_ANON_KEY',
      'EXPO_PUBLIC_API_BASE_URL',
    ]);
  });

  it('fails an EAS build that is missing the web API base URL, naming it', () => {
    expect(() =>
      assertBuildEnv({ ...COMPLETE, EAS_BUILD: 'true', EXPO_PUBLIC_API_BASE_URL: undefined }),
    ).toThrow(/EXPO_PUBLIC_API_BASE_URL/);
  });

  it('fails an EAS build that is missing the Supabase URL, naming it', () => {
    expect(() =>
      assertBuildEnv({ ...COMPLETE, EAS_BUILD: 'true', EXPO_PUBLIC_SUPABASE_URL: undefined }),
    ).toThrow(/EXPO_PUBLIC_SUPABASE_URL/);
  });

  it('fails an EAS build that is missing the anon key, naming it', () => {
    expect(() =>
      assertBuildEnv({ ...COMPLETE, EAS_BUILD: 'true', EXPO_PUBLIC_SUPABASE_ANON_KEY: undefined }),
    ).toThrow(/EXPO_PUBLIC_SUPABASE_ANON_KEY/);
  });

  it('treats blank values as missing', () => {
    expect(() =>
      assertBuildEnv({ EAS_BUILD: 'true', EXPO_PUBLIC_SUPABASE_URL: '  ', EXPO_PUBLIC_SUPABASE_ANON_KEY: '' }),
    ).toThrow(/EXPO_PUBLIC_SUPABASE_URL.*EXPO_PUBLIC_SUPABASE_ANON_KEY/s);
  });

  it('passes an EAS build with every variable set', () => {
    expect(() => assertBuildEnv({ EAS_BUILD: 'true', ...COMPLETE })).not.toThrow();
  });

  it('fails an Android EAS build without the Firebase config file, blank included', () => {
    const android = { ...COMPLETE, EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'android' };
    expect(() => assertBuildEnv(android)).toThrow(/GOOGLE_SERVICES_JSON/);
    expect(() => assertBuildEnv({ ...android, GOOGLE_SERVICES_JSON: ' ' })).toThrow(/GOOGLE_SERVICES_JSON/);
    expect(() =>
      assertBuildEnv({ ...android, GOOGLE_SERVICES_JSON: '/tmp/google-services.json' }),
    ).not.toThrow();
  });

  it('does not ask an iOS EAS build for the Firebase config file', () => {
    expect(() =>
      assertBuildEnv({ ...COMPLETE, EAS_BUILD: 'true', EAS_BUILD_PLATFORM: 'ios' }),
    ).not.toThrow();
  });

  // `eas update --environment` bundles on the publisher's machine with .env files off.
  const expoCli = (command: string) => ['node', '/app/node_modules/expo/bin/cli', command, '--json'];

  it('fails an over-the-air update that is missing a variable, naming it', () => {
    const update = { ...COMPLETE, EXPO_NO_DOTENV: '1' };
    expect(() => assertBuildEnv({ ...update, EXPO_PUBLIC_API_BASE_URL: undefined }, expoCli('export'))).toThrow(
      /EAS update is missing.*EXPO_PUBLIC_API_BASE_URL/,
    );
    expect(() => assertBuildEnv(update, expoCli('export'))).not.toThrow();
  });

  it("lets eas read the config before it has the environment's variables", () => {
    // `eas build` and `eas update` both start with `expo config`, .env files off.
    expect(() => assertBuildEnv({ EXPO_NO_DOTENV: '1' }, expoCli('config'))).not.toThrow();
  });

  it('leaves local runs alone, where .env.local may supply the values later or not at all', () => {
    expect(() => assertBuildEnv({})).not.toThrow();
    expect(() => assertBuildEnv({ EAS_BUILD: 'false' })).not.toThrow();
  });
});
