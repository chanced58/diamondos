/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_ORGANIZATION_HOME_LAYOUT, type OrganizationHomeLayout } from '@baseball/shared';
import { HomeLayoutEditor } from '../HomeLayoutEditor';

const ORG_ID = '44444444-4444-4444-8444-444444444444';
const mockSave = jest.fn();
const mockRefresh = jest.fn();

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('../actions', () => ({ saveOrganizationHomeLayoutAction: (...args: unknown[]) => mockSave(...args) }));

const notes = {
  register: { shown: false, note: 'Shows while registration is open' },
  announcements: { shown: true, note: '2 showing' },
  leagues: { shown: true, note: '2 showing' },
  sponsors: { shown: false, note: 'Hidden' },
};
const initial: OrganizationHomeLayout = { main: ['register', 'announcements', 'leagues', 'sponsors'], side: [] };

const show = (layout = initial) => render(<HomeLayoutEditor organizationId={ORG_ID} initial={layout} notes={notes} />);
const sections = (column: string) =>
  within(screen.getByRole('list', { name: column }))
    .queryAllByRole('listitem')
    .map((item) => item.getAttribute('data-section'));
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const disabled = (name: string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('HomeLayoutEditor', () => {
  it('should show each section in its column with whether visitors see it', () => {
    show({ main: ['leagues', 'register', 'announcements'], side: ['sponsors'] });
    expect(sections('Main column')).toEqual(['leagues', 'register', 'announcements']);
    expect(sections('Side column')).toEqual(['sponsors']);
    expect(screen.getByText('Shows while registration is open')).toBeTruthy();
  });

  it('should save the arranged layout once, on Save layout', async () => {
    mockSave.mockResolvedValue(null);
    show();
    expect(disabled('Save layout')).toBe(true);
    click('Move Our sponsors to side column');
    click('Move Leagues up');
    expect(mockSave).not.toHaveBeenCalled();
    click('Save layout');
    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith({
        organizationId: ORG_ID,
        layout: { main: ['register', 'leagues', 'announcements'], side: ['sponsors'] },
      }),
    );
    expect(await screen.findByText('Layout saved.')).toBeTruthy();
    expect(mockRefresh).toHaveBeenCalled();
    expect(disabled('Save layout')).toBe(true);
  });

  it('should keep the draft and show the reason when saving fails', async () => {
    mockSave.mockResolvedValue('Something went wrong. Please try again.');
    show();
    click('Move Our sponsors to side column');
    click('Save layout');
    expect((await screen.findByRole('alert')).textContent).toContain('Something went wrong');
    expect(sections('Side column')).toEqual(['sponsors']);
    expect(disabled('Save layout')).toBe(false);
  });

  it('should undo unsaved changes and reset to the default order', () => {
    const saved: OrganizationHomeLayout = { main: ['leagues', 'register', 'announcements'], side: ['sponsors'] };
    show(saved);
    click('Move Leagues down');
    click('Undo changes');
    expect(sections('Main column')).toEqual(saved.main);
    click('Reset to default');
    expect(sections('Main column')).toEqual(DEFAULT_ORGANIZATION_HOME_LAYOUT.main);
    expect(sections('Side column')).toEqual([]);
    expect(disabled('Save layout')).toBe(false);
  });

  it('should keep an unsaved draft through a refresh, and follow a layout saved elsewhere', () => {
    const { rerender } = show();
    click('Move Our sponsors to side column');
    rerender(<HomeLayoutEditor organizationId={ORG_ID} initial={{ main: [...initial.main], side: [] }} notes={notes} />);
    expect(sections('Side column')).toEqual(['sponsors']);
    rerender(<HomeLayoutEditor organizationId={ORG_ID} initial={{ main: ['register', 'announcements', 'sponsors'], side: ['leagues'] }} notes={notes} />);
    expect(sections('Side column')).toEqual(['leagues']);
    expect(screen.getByText('Another admin changed this layout, so your unsaved changes were replaced.')).toBeTruthy();
  });

  it('should keep a move made after saving when the refreshed page brings the saved layout', async () => {
    mockSave.mockResolvedValue(null);
    const { rerender } = show();
    click('Move Our sponsors to side column');
    click('Save layout');
    await screen.findByText('Layout saved.');
    click('Move Leagues up');
    rerender(
      <HomeLayoutEditor organizationId={ORG_ID} initial={{ main: ['register', 'announcements', 'leagues'], side: ['sponsors'] }} notes={notes} />,
    );
    expect(sections('Main column')).toEqual(['register', 'leagues', 'announcements']);
    expect(disabled('Save layout')).toBe(false);
  });

  it('should turn off moves at the edge of a column and keep the keyboard on the moved section', () => {
    show();
    expect(disabled('Move Register banner up')).toBe(true);
    expect(disabled('Move Our sponsors down')).toBe(true);
    screen.getByRole('button', { name: 'Move Announcements up' }).focus();
    click('Move Announcements up');
    const row = document.querySelector('[data-section="announcements"]');
    expect(row?.contains(document.activeElement)).toBe(true);
    click('Move Announcements to side column');
    expect(document.querySelector('[data-section="announcements"]')?.contains(document.activeElement)).toBe(true);
  });
});
