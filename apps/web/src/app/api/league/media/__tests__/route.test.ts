import { POST } from '../route';

const mockGetUser = jest.fn();
const mockAuthorize = jest.fn();
const mockUpload = jest.fn();
const mockAuthorizeOrganization = jest.fn();
const mockAuthorizeTeam = jest.fn();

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

jest.mock('@/lib/services/organizations/organization-promotions', () => ({
  authorizeOrganizationPromotionWrite: (...args: unknown[]) => mockAuthorizeOrganization(...args),
}));

jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

jest.mock('@/lib/services/teams/team-sponsors', () => ({
  authorizeTeamSponsorWrite: (...args: unknown[]) => mockAuthorizeTeam(...args),
}));

const { reportError } = jest.requireMock('@/lib/errors/report-error') as { reportError: jest.Mock };

const TEAM_ID = '33333333-3333-4333-8333-333333333333';
const OPPONENT_TEAM_ID = '44444444-4444-4444-8444-444444444444';
const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';

function form(file: Blob | null, fields: Record<string, string> = { leagueId: LEAGUE_ID, kind: 'sponsorAds' }) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  if (file) body.append('file', file, 'photo');
  // Browsers send the length of a form upload; the route refuses one without it.
  const length = (file?.size ?? 0) + 1024;
  return new Request('https://example.test/api/league/media', { method: 'POST', body, headers: { 'content-length': String(length) } });
}

const SIGNATURES: Record<string, number[]> = {
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/webp': [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};

/** A file of `bytes` bytes that starts with the real signature of `type` (zeros for any other type). */
function image(type: string, bytes = 16) {
  const data = new Uint8Array(Math.max(bytes, 16));
  data.set(SIGNATURES[type] ?? []);
  return new Blob([data.slice(0, bytes)], { type });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
  mockAuthorize.mockResolvedValue({ ok: true, data: {} });
  mockUpload.mockResolvedValue({ data: {}, error: null });
  mockAuthorizeOrganization.mockResolvedValue({ ok: true, data: {} });
  mockAuthorizeTeam.mockResolvedValue({ ok: true, data: {} });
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

  it('should refuse bytes that are not the image they claim to be', async () => {
    const response = await POST(form(new Blob([new Uint8Array(16)], { type: 'image/webp' })) as never);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Use a PNG, JPEG or WebP photo.' });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should store a photo as the type its bytes show', async () => {
    const pngLabelledJpeg = new Blob([new Uint8Array(SIGNATURES['image/png'].concat(new Array(8).fill(0)))], { type: 'image/jpeg' });
    const response = await POST(form(pngLabelledJpeg) as never);
    const body = await response.json();
    expect(body.path).toMatch(/\.png$/);
    expect(mockUpload).toHaveBeenCalledWith('league-media', body.path, expect.anything(), { contentType: 'image/png', upsert: false });
  });

  it('should refuse a body declared larger than a photo can be before reading it', async () => {
    const request = form(image('image/png'));
    const big = new Request(request.url, { method: 'POST', body: request.body, headers: { ...Object.fromEntries(request.headers), 'content-length': String(7 * 1024 * 1024) }, duplex: 'half' } as RequestInit);
    const response = await POST(big as never);
    expect(response.status).toBe(413);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse an upload that does not say how big it is before reading it', async () => {
    const body = new FormData();
    body.append('leagueId', LEAGUE_ID);
    body.append('kind', 'sponsorAds');
    body.append('file', image('image/png'), 'photo');
    const response = await POST(new Request('https://example.test/api/league/media', { method: 'POST', body }) as never);
    expect(response.status).toBe(411);
    expect(mockUpload).not.toHaveBeenCalled();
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

  it("should upload an organization's photo under its organizations folder", async () => {
    const response = await POST(form(image('image/png'), { organizationId: ORG_ID, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.path).toMatch(new RegExp(`^organizations/${ORG_ID}/ads/[0-9a-f-]{36}\\.png$`));
    expect(mockAuthorizeOrganization).toHaveBeenCalledWith(expect.anything(), 'admin-1', ORG_ID);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('should refuse an organization the actor cannot write to', async () => {
    mockAuthorizeOrganization.mockResolvedValue({ ok: false, code: 'conflict', error: 'A home page needs an organization with two or more leagues.' });
    const response = await POST(form(image('image/png'), { organizationId: ORG_ID, kind: 'announcements' }) as never);
    expect(response.status).toBe(409);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse both a league and an organization', async () => {
    const response = await POST(form(image('image/png'), { leagueId: LEAGUE_ID, organizationId: ORG_ID, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(400);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse neither a league nor an organization', async () => {
    const response = await POST(form(image('image/png'), { kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(400);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("should upload a team's sponsor photo under its teams folder", async () => {
    const response = await POST(form(image('image/png'), { teamId: TEAM_ID, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.path).toMatch(new RegExp(`^teams/${TEAM_ID}/ads/[0-9a-f-]{36}\\.png$`));
    expect(mockAuthorizeTeam).toHaveBeenCalledWith(expect.anything(), 'admin-1', { kind: 'team', id: TEAM_ID });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockAuthorizeOrganization).not.toHaveBeenCalled();
  });

  it("should upload a league-owned team's sponsor photo under its opponent-teams folder", async () => {
    const response = await POST(form(image('image/jpeg'), { opponentTeamId: OPPONENT_TEAM_ID, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.path).toMatch(new RegExp(`^opponent-teams/${OPPONENT_TEAM_ID}/ads/[0-9a-f-]{36}\\.jpg$`));
    expect(mockAuthorizeTeam).toHaveBeenCalledWith(expect.anything(), 'admin-1', { kind: 'opponent_team', id: OPPONENT_TEAM_ID });
  });

  it('should refuse announcements for a team', async () => {
    const response = await POST(form(image('image/png'), { teamId: TEAM_ID, kind: 'announcements' }) as never);
    expect(response.status).toBe(400);
    expect(mockAuthorizeTeam).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse announcements for a league-owned team', async () => {
    const response = await POST(form(image('image/png'), { opponentTeamId: OPPONENT_TEAM_ID, kind: 'announcements' }) as never);
    expect(response.status).toBe(400);
    expect(mockAuthorizeTeam).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse a team together with a league', async () => {
    const response = await POST(form(image('image/png'), { teamId: TEAM_ID, leagueId: LEAGUE_ID, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(400);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('should refuse a team the actor cannot write sponsors for', async () => {
    mockAuthorizeTeam.mockResolvedValue({ ok: false, code: 'forbidden', error: "This team's plan doesn't include sponsors." });
    const response = await POST(form(image('image/png'), { teamId: TEAM_ID, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(403);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each([
    ['league', { leagueId: LEAGUE_ID }, 'league.promotions'],
    ['organization', { organizationId: ORG_ID }, 'organization.promotions'],
    ['team', { teamId: TEAM_ID }, 'team.sponsors'],
    ['league-owned team', { opponentTeamId: OPPONENT_TEAM_ID }, 'team.sponsors'],
  ])('should report a failed %s upload with its own id', async (_name, ids, area) => {
    mockUpload.mockResolvedValue({ data: null, error: { message: 'storage down' } });
    const response = await POST(form(image('image/png'), { ...ids, kind: 'sponsorAds' }) as never);
    expect(response.status).toBe(500);
    expect(reportError).toHaveBeenCalledWith(
      area,
      expect.anything(),
      expect.objectContaining({ details: { ...ids, kind: 'sponsorAds', step: 'upload' } }),
    );
  });
});
