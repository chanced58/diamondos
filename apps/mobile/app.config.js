// Static config lives in app.json; Expo passes it in as `config`. This file
// only adds the build-time env check (see build-env.js) and the Firebase config
// file Android pushes need, which is kept out of the repo.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { assertBuildEnv } = require('./build-env');

module.exports = ({ config }) => {
  assertBuildEnv(process.env);

  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  if (!googleServicesFile) return config;
  return { ...config, android: { ...config.android, googleServicesFile } };
};
