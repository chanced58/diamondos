import { readFileSync } from 'fs';
import { join } from 'path';
import { schema } from '../db/schema';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { checkProblem, isLaterVersion, readSchemaVersion, recordProblem } = require('../../scripts/native-runtime');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const record = require('../../native-runtime.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const appConfig = require('../../app.json');

const RECORDED = { version: '1.3.9', schemaVersion: 6, fingerprint: { android: 'a1', ios: 'i1' } };
const NATIVE_CHANGE = { ...RECORDED, fingerprint: { android: 'a2', ios: 'i1' } };
const SCHEMA_CHANGE = { ...RECORDED, schemaVersion: 7 };

describe('native runtime check', () => {
  it('should pass when nothing changed', () => {
    expect(checkProblem(RECORDED, RECORDED)).toBeNull();
  });

  it('should ask for a new version when the native project changed under the same one', () => {
    expect(checkProblem(RECORDED, NATIVE_CHANGE)).toMatch(/the android native project changed.*Raise "version"/);
  });

  it('should ask for a new version when the WatermelonDB schema changed under the same one', () => {
    expect(checkProblem(RECORDED, SCHEMA_CHANGE)).toMatch(/schema \(6 to 7\) changed.*Raise "version"/);
  });

  it('should ask for a new record once the version is raised', () => {
    expect(checkProblem(RECORDED, { ...NATIVE_CHANGE, version: '1.3.10' })).toMatch(/runtime:record/);
  });
});

describe('recording a native runtime', () => {
  it('should refuse another native project under a version that may be installed', () => {
    expect(recordProblem(RECORDED, NATIVE_CHANGE)).toMatch(/--unreleased/);
    expect(recordProblem(RECORDED, SCHEMA_CHANGE)).toMatch(/--unreleased/);
  });

  it('should replace the record for a version no one installed', () => {
    expect(recordProblem(RECORDED, NATIVE_CHANGE, { unreleased: true })).toBeNull();
  });

  it('should accept a later version and refuse an older one', () => {
    expect(recordProblem(RECORDED, { ...NATIVE_CHANGE, version: '1.3.10' })).toBeNull();
    expect(recordProblem(RECORDED, { ...RECORDED, version: '1.3.8' })).toMatch(/older/);
  });

  it('should compare version parts as numbers', () => {
    expect(isLaterVersion('1.3.10', '1.3.9')).toBe(true);
    expect(isLaterVersion('1.3.9', '1.3.10')).toBe(false);
    expect(isLaterVersion('1.3.9', '1.3.9')).toBe(false);
  });
});

describe('native-runtime.json', () => {
  it('should be for the current app version and schema', () => {
    expect(record.version).toBe(appConfig.expo.version);
    expect(record.schemaVersion).toBe(schema.version);
  });

  it('should read the schema version the app uses', () => {
    const source = readFileSync(join(__dirname, '../db/schema.ts'), 'utf8');
    expect(readSchemaVersion(source)).toBe(schema.version);
    expect(() => readSchemaVersion('no version here')).toThrow(/schema\.ts/);
  });
});
