/** @jest-environment jsdom */
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'node:util';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PublicRegistrationForm } from '@/lib/services/registration/public-registration';
import { RegistrationForm } from '../RegistrationForm';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const KEY = '11111111-1111-4111-8111-111111111111';
const SECOND_KEY = '11111111-1111-4111-8111-111111111112';
const THIRD_KEY = '11111111-1111-4111-8111-111111111113';
const randomUUID = jest.fn();
// The digest of any text: 32 bytes of 0xab, so the hex is 'ab' x 32.
const digest = jest.fn(async (_algorithm: string, _data: Uint8Array) => new Uint8Array(32).fill(0xab).buffer);
Object.defineProperty(globalThis, 'crypto', { value: { randomUUID, subtle: { digest } }, configurable: true });
if (typeof globalThis.TextEncoder === 'undefined') {
  Object.defineProperty(globalThis, 'TextEncoder', { value: NodeTextEncoder, configurable: true });
}

const PERIOD = {
  id: '22222222-2222-4222-8222-222222222222',
  seasonName: 'Spring 2027',
  opensAt: '2027-01-01T00:00:00Z',
  closesAt: '2027-03-01T00:00:00Z',
  timeZone: 'America/Chicago',
  ageAsOf: '2027-04-30',
  introText: null,
  waiverText: 'Waiver text',
  contactEmail: 'rec@example.com',
  contactPhone: null,
  questionsRevision: 4,
  waiverSha256: 'cd'.repeat(32),
};

const leagues: PublicRegistrationForm['leagues'] = [
  { periodLeagueId: 'pl-t', leagueId: 'l-t', name: 'T-Ball', ageMin: 4, ageMax: 6, feeCents: 5000, paymentInstructions: 'Venmo @rec', waitlistOnly: false },
  { periodLeagueId: 'pl-m', leagueId: 'l-m', name: 'Minors', ageMin: 7, ageMax: 9, feeCents: 7500, paymentInstructions: null, waitlistOnly: false },
  { periodLeagueId: 'pl-a', leagueId: 'l-a', name: 'Majors A', ageMin: 10, ageMax: 12, feeCents: 0, paymentInstructions: null, waitlistOnly: false },
  { periodLeagueId: 'pl-b', leagueId: 'l-b', name: 'Majors B', ageMin: 10, ageMax: 12, feeCents: 2500, paymentInstructions: null, waitlistOnly: true },
];

function makeForm(overrides: Partial<PublicRegistrationForm> = {}) {
  return {
    organization: { id: 'org', name: 'Rec', slug: 'rec', autoCreated: false },
    state: 'open',
    period: PERIOD,
    leagues,
    questions: [
      { id: 'q-1', label: 'Shirt size', helpText: null, kind: 'short_text', options: [], required: false, leagueIds: ['l-m'] },
    ],
    ...overrides,
  } as PublicRegistrationForm & { period: NonNullable<PublicRegistrationForm['period']> };
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function fillBasics() {
  type('Parent first name', 'Pat');
  type('Parent last name', 'Lee');
  type('Parent email', 'pat@example.com');
  type('Parent phone', '555-555-1234');
  type('Emergency contact name', 'Sam');
  type('Emergency contact phone', '555-555-9999');
}

function fillPlayer(n: number, birthdate: string) {
  type(`Player ${n} first name`, 'Kid');
  type(`Player ${n} last name`, 'Lee');
  type(`Player ${n} birthdate`, birthdate);
}

const fetchMock = jest.fn();
beforeEach(() => {
  fetchMock.mockReset();
  (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;
  randomUUID.mockReset();
  randomUUID.mockReturnValueOnce(KEY).mockReturnValueOnce(SECOND_KEY).mockReturnValueOnce(THIRD_KEY);
});

const registered = {
  ok: true,
  status: 200,
  json: async () => ({
    submissionId: 's',
    duplicate: false,
    registrations: [
      { id: 'r', periodLeagueId: 'pl-m', leagueName: 'Minors', playerName: 'Kid Lee', feeCents: 7500, paymentInstructions: null, waitlisted: false },
    ],
  }),
};

const submit = () => fireEvent.submit(screen.getByRole('button', { name: 'Submit registration' }).closest('form')!);

describe('RegistrationForm', () => {
  it('offers only fitting leagues and preselects a single fit', () => {
    render(<RegistrationForm form={makeForm()} />);
    fillPlayer(1, '2018-01-01'); // 9 on 2027-04-30
    const select = screen.getByLabelText('Player 1 league') as HTMLSelectElement;
    expect(select.value).toBe('l-m');
    expect(Array.from(select.options).map((o) => o.textContent)).not.toContain('T-Ball');
  });

  it('shows the contact message when no league fits', () => {
    render(<RegistrationForm form={makeForm()} />);
    fillPlayer(1, '2000-01-01');
    expect(screen.getByText('No league fits this birthdate. Contact rec@example.com.')).toBeTruthy();
    expect(screen.queryByLabelText('Player 1 league')).toBeNull();
  });

  it('adds the contact phone to the no-fit message when the organization gave one', () => {
    render(<RegistrationForm form={makeForm({ period: { ...PERIOD, contactPhone: '555-0100' } })} />);
    fillPlayer(1, '2000-01-01');
    expect(screen.getByText('No league fits this birthdate. Contact rec@example.com or 555-0100.')).toBeTruthy();
  });

  it('labels waitlist-only leagues and asks a league question only after the league is chosen', () => {
    render(<RegistrationForm form={makeForm()} />);
    fillPlayer(1, '2016-06-01'); // 10: two fit
    const select = screen.getByLabelText('Player 1 league') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(Array.from(select.options).map((o) => o.textContent)).toContain('Majors B (Waitlist)');
    expect(screen.queryByLabelText(/Shirt size/)).toBeNull();
    type('Player 1 birthdate', '2018-01-01');
    expect(screen.getByLabelText(/Shirt size/)).toBeTruthy();
  });

  it('hides Add another player at six players', () => {
    render(<RegistrationForm form={makeForm()} />);
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: 'Add another player' }));
    expect(screen.queryByRole('button', { name: 'Add another player' })).toBeNull();
    expect(screen.getByLabelText('Player 6 first name')).toBeTruthy();
  });

  it('totals the chosen leagues fees, leaving waitlisted and no-fee leagues out', () => {
    render(<RegistrationForm form={makeForm()} />);
    fillPlayer(1, '2018-01-01'); // Minors $75
    fireEvent.click(screen.getByRole('button', { name: 'Add another player' }));
    fillPlayer(2, '2021-01-01'); // 5: T-Ball $50
    fireEvent.click(screen.getByRole('button', { name: 'Add another player' }));
    fillPlayer(3, '2016-06-01');
    type('Player 3 league', 'l-b'); // waitlist, not counted
    const summary = screen.getByLabelText('Fee summary');
    expect(summary.textContent).toContain('Total$125');
    expect(summary.textContent).toContain('Waitlist');
    fireEvent.change(screen.getByLabelText('Player 3 league'), { target: { value: 'l-a' } });
    expect(screen.getByLabelText('Fee summary').textContent).toContain('No fee');
  });

  it('reuses the idempotency key when retrying after a network error', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(registered);
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    await screen.findByRole('alert');
    submit();
    await screen.findByText(/You're registered for Spring 2027/);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string));
    expect(bodies).toHaveLength(2);
    expect(bodies[0].idempotencyKey).toBe(KEY);
    expect(bodies[1].idempotencyKey).toBe(KEY);
    expect(bodies[0].players[0].periodLeagueId).toBe('pl-m');
    expect(bodies[0].waiverAccepted).toBe(true);
  });

  it('reuses the key after a server failure and uses a new one after a refusal', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ error: 'Something went wrong.', code: 'failed' }) })
      .mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: 'Check the form.', code: 'invalid' }) })
      .mockResolvedValueOnce(registered);
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Something went wrong.'));
    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Check the form.'));
    submit();
    await screen.findByText(/You're registered for Spring 2027/);
    const keys = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string).idempotencyKey);
    expect(keys).toEqual([KEY, KEY, SECOND_KEY]);
  });

  it('sends the SHA-256 of the waiver it shows', async () => {
    fetchMock.mockResolvedValueOnce(registered);
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    await screen.findByText(/You're registered for Spring 2027/);
    expect(digest).toHaveBeenCalledWith('SHA-256', expect.anything());
    expect(new NodeTextDecoder().decode(digest.mock.calls[0][1])).toBe('Waiver text');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).waiverSha256).toBe('ab'.repeat(32));
  });

  it('sends the questions revision it shows', async () => {
    fetchMock.mockResolvedValueOnce(registered);
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    await screen.findByText(/You're registered for Spring 2027/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).questionsRevision).toBe(4);
  });

  it('sends the server\'s waiver hash when the browser cannot hash', async () => {
    digest.mockRejectedValueOnce(new Error('no subtle crypto'));
    fetchMock.mockResolvedValueOnce(registered);
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    await screen.findByText(/You're registered for Spring 2027/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).waiverSha256).toBe('cd'.repeat(32));
  });

  it.each([
    ['The waiver changed. Review it and submit again.', false],
    ["The form's questions changed. Review them and submit again.", true],
  ])('offers to load the latest form after %j', async (message, waiverStaysAccepted) => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: message, code: 'conflict' }) });
    mockRefresh.mockClear();
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Load the latest form' }));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('checkbox', { name: /I am the parent/ }) as HTMLInputElement).checked).toBe(waiverStaysAccepted);
    expect((screen.getByLabelText('Player 1 first name') as HTMLInputElement).value).toBe('Kid');
  });

  it('shows the contact on the confirmation and moves focus to its heading', async () => {
    fetchMock.mockResolvedValueOnce(registered);
    render(<RegistrationForm form={makeForm({ period: { ...PERIOD, contactPhone: '555-0100' } })} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    const heading = await screen.findByRole('heading', { name: /You're registered for Spring 2027/ });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('link', { name: 'rec@example.com' }).getAttribute('href')).toBe('mailto:rec@example.com');
    expect(screen.getByRole('link', { name: '555-0100' }).getAttribute('href')).toBe('tel:555-0100');
  });

  it('shows a 409 response error in the alert', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'Registration is closed.', code: 'conflict' }) });
    render(<RegistrationForm form={makeForm()} />);
    fillBasics();
    fillPlayer(1, '2018-01-01');
    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent/ }));
    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Registration is closed.'));
  });
});
