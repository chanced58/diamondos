const { createHash } = require('node:crypto');

/**
 * The EAS runtime version: which builds an over-the-air update may run on.
 *
 * The app version alone isn't enough. Two release branches can each record
 * 1.3.10 for a different native project or database schema, and EAS would then
 * offer one's updates to the other's builds. Adding a hash of what the version
 * was recorded for (native-runtime.json) keeps them apart.
 */
function runtimeVersionOf({ version, schemaVersion, schemaSignature, fingerprint }) {
  const contents = JSON.stringify([schemaVersion, schemaSignature, fingerprint.android, fingerprint.ios]);
  return `${version}-${createHash('sha256').update(contents).digest('hex').slice(0, 12)}`;
}

module.exports = { runtimeVersionOf };
