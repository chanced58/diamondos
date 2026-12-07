import type { SupabaseClient } from '@supabase/supabase-js';

const IMPORTS_BUCKET = 'imports';

/** Uploaded import files are kept this long for the admin to finish the import. */
export const IMPORT_UPLOAD_RETENTION_DAYS = 7;
/** Files named per database call; the rest go on the next run. */
const EXPIRE_LIMIT = 1000;
/** Paths per Storage remove request. */
const REMOVE_CHUNK = 100;

export interface ExpireImportUploadsResult {
  /** Files the Storage API reported deleting. */
  removed: number;
  /** Files whose removal failed; the next run names them again. */
  failed: number;
}

/**
 * Remove historical-import uploads older than the retention period that were
 * never imported. `expire_import_uploads` marks their unfinished batches failed
 * and names the files; they are removed through the Storage API because the
 * database refuses a direct delete from storage.objects.
 *
 * Throws when the database call fails. A failed removal is logged and counted,
 * not thrown, so one bad chunk doesn't hold back the others.
 */
export async function expireImportUploads(db: SupabaseClient): Promise<ExpireImportUploadsResult> {
  const { data, error } = await db.rpc('expire_import_uploads', {
    p_older_than_days: IMPORT_UPLOAD_RETENTION_DAYS,
    p_limit: EXPIRE_LIMIT,
  });
  if (error) throw new Error(`expire_import_uploads failed: ${error.message}`);

  const paths = ((data ?? []) as { path: string }[]).map((row) => row.path);
  let removed = 0;
  let failed = 0;
  for (let start = 0; start < paths.length; start += REMOVE_CHUNK) {
    const chunk = paths.slice(start, start + REMOVE_CHUNK);
    const { data: deleted, error: removeError } = await db.storage.from(IMPORTS_BUCKET).remove(chunk);
    if (removeError) {
      console.error(
        `[historical-import] expired upload removal failed paths=${chunk.length} first=${chunk[0]}:`,
        removeError,
      );
      failed += chunk.length;
      continue;
    }
    // Storage answers with the objects it deleted. A path already gone (a
    // commit or an overlapping run removed it) is no error and not counted.
    removed += deleted?.length ?? 0;
  }
  return { removed, failed };
}
