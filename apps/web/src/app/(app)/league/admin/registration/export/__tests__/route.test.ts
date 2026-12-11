import { GET } from '../route';

const mockGetUser = jest.fn();
const mockLoad = jest.fn();
const mockLeagueRead = jest.fn();

jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: () => mockGetUser() } }),
}));
jest.mock('@/lib/services/registration/registration-review', () => ({
  loadLeagueRegistrationAdmin: (...args: unknown[]) => mockLoad(...args),
}));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => mockLeagueRead() }) }) }),
  }),
}));

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const PERIOD = '22222222-2222-4222-8222-222222222222';

function row(id: string, firstName: string, status: string, paid: boolean) {
  return {
    id,
    status,
    waitlisted: false,
    paid,
    paidMarkedAt: null,
    paidMarkedByName: null,
    firstName,
    lastName: 'Núñez',
    dateOfBirth: '2016-04-02',
    age: 10,
    gender: null,
    parent: { firstName: 'Pat', lastName: 'Núñez', email: 'pat@example.com', phone: '208-555-0100' },
    emergency: { name: 'Sam', phone: '208-555-0101' },
    answers: [],
    submittedAt: '2026-12-01T18:00:00Z',
    updatedAt: 'x',
    playerId: null,
    adminNote: null,
    possibleDuplicate: false,
    candidates: [],
  };
}

const view = {
  periods: [{ id: PERIOD, seasonName: 'Spring 2027', status: 'published' }],
  periodId: PERIOD,
  questions: [],
  rows: [row('r1', 'José', 'pending', true), row('r2', 'Ana', 'pending', false)],
};

const request = (query: string) => new Request(`https://example.com/league/admin/registration/export?${query}`);

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
  mockLeagueRead.mockResolvedValue({ data: { slug: 'north-rec' }, error: null });
  mockLoad.mockResolvedValue({ ok: true, data: view });
});

describe('GET /league/admin/registration/export', () => {
  it('answers 401 for a signed-out caller', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    expect((await GET(request(`leagueId=${LEAGUE}&periodId=${PERIOD}`))).status).toBe(401);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('answers 400 without a league and period', async () => {
    expect((await GET(request(`leagueId=${LEAGUE}`))).status).toBe(400);
  });

  it("answers the loader's refusal for someone who isn't staff of the league", async () => {
    mockLoad.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Not allowed.' });
    expect((await GET(request(`leagueId=${LEAGUE}&periodId=${PERIOD}`))).status).toBe(403);
  });

  it('sends a UTF-8 CSV with a byte order mark, named for the league and season', async () => {
    const response = await GET(request(`leagueId=${LEAGUE}&periodId=${PERIOD}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="registrations-north-rec-spring-2027.csv"',
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    expect(text).toContain('José,Núñez');
    expect(mockLoad).toHaveBeenCalledWith(expect.anything(), 'u1', { leagueId: LEAGUE, periodId: PERIOD });
  });

  it('reports a failed league read and still sends the file, named "league"', async () => {
    mockLeagueRead.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const response = await GET(request(`leagueId=${LEAGUE}&periodId=${PERIOD}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="registrations-league-spring-2027.csv"');
    expect(jest.requireMock('@/lib/errors/report-error').reportError).toHaveBeenCalledWith(
      'registration.review',
      { message: 'boom' },
      { details: { leagueId: LEAGUE, step: 'export-slug' } },
    );
  });

  it('keeps only the rows the filters on screen show', async () => {
    const response = await GET(request(`leagueId=${LEAGUE}&periodId=${PERIOD}&paid=unpaid`));
    const text = await response.text();
    expect(text).toContain('Ana');
    expect(text).not.toContain('José');
  });
});
