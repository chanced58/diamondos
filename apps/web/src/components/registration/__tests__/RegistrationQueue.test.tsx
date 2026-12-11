/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { RegistrationRow } from '@/lib/services/registration/registration-review';
import { RegistrationQueue, type RegistrationQueueActions } from '../RegistrationQueue';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const PERIOD_ID = '22222222-2222-4222-8222-222222222222';
const STAMP = '2026-12-11 10:15:30.123456+00';

function row(over: Partial<RegistrationRow> = {}): RegistrationRow {
  return {
    id: 'r1',
    status: 'pending',
    waitlisted: false,
    paid: false,
    paidMarkedAt: null,
    paidMarkedByName: null,
    firstName: 'Jane',
    lastName: 'Doe',
    dateOfBirth: '2016-04-02',
    age: 10,
    gender: null,
    parent: { firstName: 'Pat', lastName: 'Doe', email: 'pat@example.com', phone: '208-555-0100' },
    emergency: { name: 'Sam Doe', phone: '208-555-0101' },
    answers: [],
    submittedAt: '2026-12-01T18:00:00Z',
    updatedAt: STAMP,
    playerId: null,
    adminNote: null,
    possibleDuplicate: false,
    candidates: [],
    ...over,
  };
}

const withCandidates = row({
  candidates: [
    {
      playerId: '33333333-3333-4333-8333-333333333333',
      name: 'Jane Doe',
      dateOfBirth: '2016-04-02',
      sameBirthdate: true,
      leagueName: '10U',
      teamName: 'Blue Jays',
    },
    {
      playerId: '44444444-4444-4444-8444-444444444444',
      name: 'Jane Doe',
      dateOfBirth: null,
      sameBirthdate: false,
      leagueName: 'Majors',
      teamName: null,
    },
  ],
});

function actions(over: Partial<RegistrationQueueActions> = {}): RegistrationQueueActions {
  return {
    accept: jest.fn().mockResolvedValue(null),
    reject: jest.fn().mockResolvedValue(null),
    withdraw: jest.fn().mockResolvedValue(null),
    setPaid: jest.fn().mockResolvedValue(null),
    remove: jest.fn().mockResolvedValue(null),
    ...over,
  };
}

function renderQueue(rows: RegistrationRow[], acts = actions(), readOnly = false) {
  render(<RegistrationQueue leagueId={LEAGUE_ID} periodId={PERIOD_ID} rows={rows} readOnly={readOnly} actions={acts} />);
  return acts;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('RegistrationQueue', () => {
  it('should offer each candidate and New player as choices, labeling a candidate with no birthdate', () => {
    renderQueue([withCandidates]);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Jane Doe' }));
    const choices = screen.getAllByRole('radio');
    expect(choices).toHaveLength(3);
    expect(screen.getByRole('radio', { name: /Jane Doe, 10U \(Blue Jays\)/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /same name, no birthdate on file/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'New player' })).toBeTruthy();
  });

  it('should send the chosen player with the exact updated_at text', async () => {
    const acts = renderQueue([withCandidates]);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Jane Doe' }));
    fireEvent.click(screen.getByRole('radio', { name: /same name, no birthdate on file/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm accept' }));
    await waitFor(() =>
      expect(acts.accept).toHaveBeenCalledWith({
        registrationId: 'r1',
        expectedUpdatedAt: STAMP,
        playerId: '44444444-4444-4444-8444-444444444444',
      }),
    );
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('should send a null player for New player', async () => {
    const acts = renderQueue([withCandidates]);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Jane Doe' }));
    fireEvent.click(screen.getByRole('radio', { name: 'New player' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm accept' }));
    await waitFor(() =>
      expect(acts.accept).toHaveBeenCalledWith({ registrationId: 'r1', expectedUpdatedAt: STAMP, playerId: null }),
    );
  });

  it('should warn that accepting a candidate on a team ends their spot there', () => {
    renderQueue([withCandidates]);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Jane Doe' }));
    expect(screen.queryByText('Accepting ends their spot on Blue Jays.')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Jane Doe, 10U \(Blue Jays\)/ }));
    expect(screen.getByText('Accepting ends their spot on Blue Jays.')).toBeTruthy();
  });

  it('should accept a row with no candidates in one click', async () => {
    const acts = renderQueue([row()]);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Jane Doe' }));
    await waitFor(() =>
      expect(acts.accept).toHaveBeenCalledWith({ registrationId: 'r1', expectedUpdatedAt: STAMP, playerId: null }),
    );
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('should hide Delete on pending rows and show it on rejected and withdrawn rows', () => {
    renderQueue([
      row(),
      row({ id: 'r2', firstName: 'Ann', status: 'rejected' }),
      row({ id: 'r3', firstName: 'Bo', status: 'withdrawn' }),
    ]);
    expect(screen.queryByRole('button', { name: 'Delete Jane Doe' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete Ann Doe' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Bo Doe' })).toBeTruthy();
  });

  it('should name the player and say a delete cannot be undone before deleting', async () => {
    const acts = renderQueue([row({ status: 'rejected' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Jane Doe' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText("Delete Jane Doe's registration? This can't be undone.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(acts.remove).toHaveBeenCalledWith('r1'));
  });

  it('should show the error of a conflict result', async () => {
    const acts = actions({ accept: jest.fn().mockResolvedValue('This registration was already decided.') });
    renderQueue([row()], acts);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Jane Doe' }));
    expect((await screen.findByRole('alert')).textContent).toContain('This registration was already decided.');
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('should send a reject note with the exact updated_at text', async () => {
    const acts = renderQueue([row()]);
    fireEvent.click(screen.getByRole('button', { name: 'Reject Jane Doe' }));
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Too old' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm reject' }));
    await waitFor(() =>
      expect(acts.reject).toHaveBeenCalledWith({ registrationId: 'r1', expectedUpdatedAt: STAMP, note: 'Too old' }),
    );
  });

  it('should toggle paid with the exact updated_at text', async () => {
    const acts = renderQueue([row()]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Paid: Jane Doe' }));
    await waitFor(() =>
      expect(acts.setPaid).toHaveBeenCalledWith({ registrationId: 'r1', paid: true, expectedUpdatedAt: STAMP }),
    );
  });

  it('should keep an open reject panel and its note when payment is marked', async () => {
    const acts = renderQueue([row()]);
    fireEvent.click(screen.getByRole('button', { name: 'Reject Jane Doe' }));
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Too old' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Paid: Jane Doe' }));
    await waitFor(() => expect(acts.setPaid).toHaveBeenCalled());
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect((screen.getByLabelText('Note (optional)') as HTMLTextAreaElement).value).toBe('Too old');
  });

  it('should show badges for a possible duplicate and a waitlisted row', () => {
    renderQueue([row({ possibleDuplicate: true, waitlisted: true })]);
    expect(screen.getByText('Possible duplicate')).toBeTruthy();
    expect(screen.getByText('Waitlist')).toBeTruthy();
  });

  it('should filter by status and carry the filters into the export link', () => {
    renderQueue([row(), row({ id: 'r2', firstName: 'Ann', status: 'accepted' })]);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'accepted' } });
    expect(screen.queryByText('Jane Doe')).toBeNull();
    expect(screen.getByText('Ann Doe')).toBeTruthy();
    const href = screen.getByRole('link', { name: 'Export CSV' }).getAttribute('href') ?? '';
    expect(href).toBe(
      `/league/admin/registration/export?leagueId=${LEAGUE_ID}&periodId=${PERIOD_ID}&status=accepted`,
    );
  });

  it('should show managers the queue with no actions', () => {
    renderQueue([row(), row({ id: 'r2', firstName: 'Ann', status: 'rejected' })], actions(), true);
    expect(screen.queryByRole('button', { name: 'Accept Jane Doe' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Ann Doe' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('link', { name: 'Export CSV' })).toBeTruthy();
  });

  it('should say who marked a registration paid and when', () => {
    renderQueue([row({ paid: true, paidMarkedByName: 'Dana Admin', paidMarkedAt: '2026-12-05T18:00:00Z' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Jane Doe' }));
    const drawer = screen.getByRole('dialog', { name: 'Registration: Jane Doe' });
    expect(within(drawer).getByText(/^Yes, marked by Dana Admin on /)).toBeTruthy();
  });

  it('should open the detail drawer with contacts and answers', () => {
    renderQueue([
      row({ answers: [{ questionId: 'q1', label: 'Shirt size', value: 'Youth M' }] }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Jane Doe' }));
    const drawer = screen.getByRole('dialog', { name: 'Registration: Jane Doe' });
    expect(within(drawer).getByText('Sam Doe')).toBeTruthy();
    expect(within(drawer).getByText('pat@example.com')).toBeTruthy();
    expect(within(drawer).getByText('Shirt size')).toBeTruthy();
    expect(within(drawer).getByText('Youth M')).toBeTruthy();
  });
});
