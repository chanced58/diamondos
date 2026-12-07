import { NextRequest } from 'next/server';
import { GET } from '../route';
import { reportError } from '@/lib/errors/report-error';
import { expireImportUploads } from '@/lib/services/historical-import/expire-uploads';

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@/lib/services/historical-import/expire-uploads', () => ({ expireImportUploads: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));

function request(authorization?: string) {
  return new NextRequest('https://example.com/api/cron/prune-import-uploads', {
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = 'secret';
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /api/cron/prune-import-uploads', () => {
  it('should refuse a caller without the cron secret', async () => {
    const res = await GET(request('Bearer wrong'));

    expect(res.status).toBe(401);
    expect(expireImportUploads).not.toHaveBeenCalled();
  });

  it('should refuse every caller when no cron secret is configured', async () => {
    delete process.env.CRON_SECRET;

    const res = await GET(request('Bearer undefined'));

    expect(res.status).toBe(401);
  });

  it('should report how many expired files it removed', async () => {
    (expireImportUploads as jest.Mock).mockResolvedValue({ removed: 3, failed: 0 });

    const res = await GET(request('Bearer secret'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, removed: 3, failed: 0 });
    expect(reportError).not.toHaveBeenCalled();
  });

  it('should answer 500 and report when some files could not be removed', async () => {
    (expireImportUploads as jest.Mock).mockResolvedValue({ removed: 1, failed: 2 });

    const res = await GET(request('Bearer secret'));

    expect(res.status).toBe(500);
    expect(reportError).toHaveBeenCalledWith(
      'cron.import-uploads',
      expect.objectContaining({ message: '2 expired import files could not be removed' }),
      { details: { removed: 1, failed: 2 } },
    );
  });

  it('should answer 500 and report when the expiry throws', async () => {
    (expireImportUploads as jest.Mock).mockRejectedValue(new Error('expire_import_uploads failed: boom'));

    const res = await GET(request('Bearer secret'));

    expect(res.status).toBe(500);
    expect(reportError).toHaveBeenCalledWith(
      'cron.import-uploads',
      expect.objectContaining({ message: 'expire_import_uploads failed: boom' }),
    );
  });
});
