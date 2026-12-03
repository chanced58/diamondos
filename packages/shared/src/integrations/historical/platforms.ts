import type { HistoricalImportPlatform } from './types';

/**
 * The source platforms the import portal offers in its platform dropdown, in
 * display order. Add a platform here together with its adapter
 * (`historicalImportAdapterFor`), the `import_source_platform` enum value and
 * `historicalImportPlatformSchema`.
 */
export interface HistoricalImportPlatformInfo {
  id: HistoricalImportPlatform;
  label: string;
  /** What to export from the platform, shown under the file picker. */
  exportHint: string;
}

export const HISTORICAL_IMPORT_PLATFORMS: readonly HistoricalImportPlatformInfo[] = [
  {
    id: 'home_team',
    label: 'Home Team Online',
    exportHint:
      "Export each season's batting and pitching stats as CSV from the league site and upload them together. " +
      'One file can cover every team; its Team column says which team each player played for.',
  },
];

export function historicalImportPlatformLabel(platform: string): string {
  return HISTORICAL_IMPORT_PLATFORMS.find((p) => p.id === platform)?.label ?? platform;
}
