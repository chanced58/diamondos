import { readFileSync } from 'fs';
import { join } from 'path';
import { migrations } from '../db/migrations';
import { schema } from '../db/schema';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { checkProblem, isLaterVersion, readSchema, recordProblem } = require('../../scripts/native-runtime');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runtimeVersionOf } = require('../../runtime-version');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const record = require('../../native-runtime.json');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const appConfig = require('../../app.json');

const RECORDED = { version: '1.3.9', schemaVersion: 6, schemaSignature: 's6', fingerprint: { android: 'a1', ios: 'i1' } };
const NATIVE_CHANGE = { ...RECORDED, fingerprint: { android: 'a2', ios: 'i1' } };
const SCHEMA_CHANGE = { ...RECORDED, schemaVersion: 7, schemaSignature: 's7' };
const UNVERSIONED_SCHEMA_CHANGE = { ...RECORDED, schemaSignature: 'other' };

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

describe('runtime version', () => {
  it('should differ for one app version recorded by two release branches', () => {
    const fromMain = { ...SCHEMA_CHANGE, version: '1.3.10' };
    const fromRelease = { ...NATIVE_CHANGE, version: '1.3.10' };
    // Each branch sees nothing wrong on its own.
    expect(recordProblem(RECORDED, fromMain)).toBeNull();
    expect(recordProblem(RECORDED, fromRelease)).toBeNull();

    expect(runtimeVersionOf(fromMain)).toMatch(/^1\.3\.10-[0-9a-f]{12}$/);
    expect(runtimeVersionOf(fromMain)).not.toBe(runtimeVersionOf(fromRelease));
  });

  it('should be the same for the same record, and follow each part of it', () => {
    const base = runtimeVersionOf(RECORDED);
    expect(runtimeVersionOf({ ...RECORDED })).toBe(base);
    for (const change of [NATIVE_CHANGE, SCHEMA_CHANGE, UNVERSIONED_SCHEMA_CHANGE]) {
      expect(runtimeVersionOf(change)).not.toBe(base);
    }
  });
});

describe('schema definition', () => {
  const source = readFileSync(join(__dirname, '../db/schema.ts'), 'utf8');

  it('should read the version the app uses', () => {
    expect(readSchema(source).version).toBe(schema.version);
  });

  it('should refuse a column changed without a new schema version', () => {
    const changed = source.replace("type: 'number'", "type: 'string'");
    expect(changed).not.toBe(source);
    const { version, signature } = readSchema(source);
    const recorded = { ...RECORDED, schemaVersion: version, schemaSignature: signature };
    const current = { ...recorded, schemaSignature: readSchema(changed).signature };

    expect(checkProblem(recorded, current)).toMatch(/still version 6.*migrations\.ts/);
    // A new app version doesn't make up for the missing migration.
    expect(recordProblem(recorded, { ...current, version: '1.3.10' })).toMatch(/migrations\.ts/);
  });

  it('should ignore comments and the order of columns', () => {
    const table = (columns: string) =>
      `import { appSchema, tableSchema } from '@nozbe/watermelondb';
       export const schema = appSchema({ version: 1, tables: [tableSchema({ name: 't', columns: [${columns}] })] });`;
    const one = readSchema(table("{ name: 'a', type: 'string' }, { name: 'b', type: 'number' }"));
    const two = readSchema(table("/* b */ { type: 'number', name: 'b' }, { name: 'a', type: 'string' }"));
    expect(two.signature).toBe(one.signature);
  });

  it('should have a migration to the current version', () => {
    expect(migrations.maxVersion).toBe(schema.version);
  });
});

describe('native-runtime.json', () => {
  it('should be for the current app version and schema', () => {
    expect(record.version).toBe(appConfig.expo.version);
    expect(record.schemaVersion).toBe(schema.version);
  });
});
