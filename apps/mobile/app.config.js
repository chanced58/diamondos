// Static config lives in app.json; Expo passes it in as `config`. This file
// only adds the build-time env check (see build-env.js), the runtime version
// over-the-air updates are matched by (see runtime-version.js) and the Firebase
// config file Android pushes need, which is kept out of the repo.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertBuildEnv } = require('./build-env');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const nativeRuntime = require('./native-runtime.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runtimeVersionOf } = require('./runtime-version');

module.exports = ({ config: staticConfig }) => {
  assertBuildEnv(process.env);
  const config = { ...staticConfig, runtimeVersion: runtimeVersionOf(nativeRuntime) };

  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  if (!googleServicesFile) return config;
  return { ...config, android: { ...config.android, googleServicesFile } };
};
