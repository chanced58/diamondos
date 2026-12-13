import { schema } from '../schema';

describe('WatermelonDB schema version', () => {
  // A version bump without a matching migration wipes the device database,
  // and with it any unsynced offline plays (CLAUDE.md, Database). The Expo SDK
  // upgrade must not change it.
  it('should keep the WatermelonDB schema at version 6 across the SDK upgrade', () => {
    expect(schema.version).toBe(6);
  });
});
