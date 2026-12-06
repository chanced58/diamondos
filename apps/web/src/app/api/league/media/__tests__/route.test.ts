import { POST } from '../route';

const mockGetUser = jest.fn();
const mockAuthorize = jest.fn();
const mockUpload = jest.fn();

jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: () => mockGetUser() } }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    storage: {
      from: (bucket: string) => ({
        upload: (path: string, body: unknown, options: unknown) => mockUpload(bucket, path, body, options),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${bucket}/${path}` } }),
      }),
    },
  }),
}));
jest.mock('@/lib/services/league-admin/league-promotions', () => ({
  authorizePromotionWrite: (...args: unknown[]) => mockAuthorize(...args),
  mediaFolder: (kind: string) => (kind === 'announcements' ? 'announcements' : 'ads'),
}));

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';

function form(file: Blob | null, fields: Record<string, string> = { leagueId: LEAGUE_ID, kind: 'sponsorAds' }) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  if (file) body.append('file', file, 'photo');
  return new Request('https://example.test/api/league/media', { method: 'POST', body });
}

const image = (type: string, bytes = 10) => new Blob([new Uint8Array(bytes)], { type });

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
  mockAuthorize.mockResolvedValue({ ok: true, data: {} });
  mockUpload.mockResolvedValue({ data: {}, error: null });
});

describe('POST /api/league/media', () => {
  it("should upload an admin's photo under the league's folder for its kind", async () => {
    const response = await POST(form(image('image/webp')) as never);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.path).toMatch(new RegExp(`^${LEAGUE_ID}/ads/[0-9a-f-]{36}\\.webp$`));
    expect(body.publicUrl).toBe(`https://cdn.test/league-media/${body.path}`);
    expect(mockAuthorize).toHaveBeenCalledWith(expect.anything(), 'admin-1', LEAGUE_ID);
    expect(mockUpload).toHaveBeenCalledWith('league-media', body.path, expect.anything(), { contentType: 'image/webp', upsert: false });
  });

  it('should name a JPEG .jpg whatever the file was called', async () => {
    const response = await POST(form(image('image/jpeg'), { leagueId: LEAGUE_ID, kind: 'announcements' }) as never);
    const body = await response.json();
    expect(body.path).toMatch(new RegExp(`^${LEAGUE_ID}/announcements/[0-9a-f-]{36}\\.jpg$`));
  });

  it('should refuse an SVG', async () => {
    const response = await POST(form(image('image/svg+xml')) as never);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Use a PNG, JPEG or WebP photo.' });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse a file over 5 MB', async () => {
    const response = await POST(form(image('image/png', 5 * 1024 * 1024 + 1)) as never);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Photos can be at most 5 MB.' });
  });

  it('should refuse an unknown kind', async () => {
    const response = await POST(form(image('image/png'), { leagueId: LEAGUE_ID, kind: 'banners' }) as never);
    expect(response.status).toBe(400);
  });

  it('should refuse a signed-out caller', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const response = await POST(form(image('image/png')) as never);
    expect(response.status).toBe(401);
  });

  it('should refuse when the plan lacks league management', async () => {
    mockAuthorize.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Announcements and sponsor ads need a plan with league management.' });
    const response = await POST(form(image('image/png')) as never);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'Announcements and sponsor ads need a plan with league management.' });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should answer 500 when the upload fails', async () => {
    mockUpload.mockResolvedValue({ data: null, error: { message: 'storage down' } });
    const response = await POST(form(image('image/png')) as never);
    expect(response.status).toBe(500);
  });
});
