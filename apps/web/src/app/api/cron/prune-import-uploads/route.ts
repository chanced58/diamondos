import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/stateless-client';
import { expireImportUploads } from '@/lib/services/historical-import/expire-uploads';
import { reportError } from '@/lib/errors/report-error';

export const dynamic = 'force-dynamic';

/**
 * Daily removal of historical-import uploads that were never imported (see
 * `expireImportUploads`). The database (pg_cron job `prune-import-uploads`)
 * calls this with `Authorization: Bearer <CRON_SECRET>`. Answers 500 when
 * anything failed, so the Jobs panel shows the run as failed.
 */
export async function GET(request: NextRequest) {
  const auth = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  try {
    const result = await expireImportUploads(db);
    if (result.failed > 0) {
      reportError('cron.import-uploads', new Error(`${result.failed} expired import files could not be removed`), {
        details: { removed: result.removed, failed: result.failed },
      });
      return NextResponse.json({ ok: false, ...result }, { status: 500 });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error(`[cron] import upload expiry failed: ${err instanceof Error ? err.message : String(err)}`);
    reportError('cron.import-uploads', err);
    return NextResponse.json({ error: 'Import upload expiry failed' }, { status: 500 });
  }
}
