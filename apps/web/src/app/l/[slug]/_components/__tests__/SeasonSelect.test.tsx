/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { SeasonSelect } from '../SeasonSelect';
import { NotStartedNote, notStartedNoteAfter } from '../NotStartedNote';

const options = [
  { season: 'Fall 2026', imported: false, current: true },
  { season: 'Spring 2026', imported: false, current: false },
  { season: 'Summer 2009', imported: true, current: false },
];

describe('SeasonSelect', () => {
  it('should label current and imported seasons', () => {
    render(<SeasonSelect action="/l/metro" options={options} active="Spring 2026" tone="surface" />);
    const select = screen.getByLabelText('Season') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Fall 2026 (current)',
      'Spring 2026',
      'Summer 2009 (imported)',
    ]);
    expect(select.value).toBe('Spring 2026');
    expect(select.name).toBe('season');
    expect(select.form?.getAttribute('action')).toBe('/l/metro');
    expect(select.form?.getAttribute('method')).toBe('get');
  });

  it('should carry the tab as a hidden field', () => {
    const { container } = render(
      <SeasonSelect action="/l/metro/stats" options={options} active="Fall 2026" hidden={{ tab: 'pitching' }} tone="surface" />,
    );
    const hidden = container.querySelector('input[type="hidden"][name="tab"]') as HTMLInputElement;
    expect(hidden.value).toBe('pitching');
  });

  it('should give the options readable text on the hero, whatever the browser draws the list with', () => {
    render(<SeasonSelect action="/l/metro" options={options} active="Fall 2026" tone="hero" />);
    for (const option of (screen.getByLabelText('Season') as HTMLSelectElement).options) {
      expect(option.className).toContain('text-gray-900');
      expect(option.className).toContain('bg-white');
    }
  });

  it('should render nothing for one season', () => {
    const { container } = render(<SeasonSelect action="/l/metro" options={[options[0]]} active="Fall 2026" tone="hero" />);
    expect(container.innerHTML).toBe('');
  });
});

describe('NotStartedNote', () => {
  it('should show the not-started note linking to the latest played season', () => {
    render(<NotStartedNote slug="metro" season="Fall 2026" latestPlayed="Spring 2026" />);
    expect(screen.getByRole('status').textContent).toBe("Fall 2026 hasn't started yet — see Spring 2026");
    expect(screen.getByRole('link', { name: 'Spring 2026' }).getAttribute('href')).toBe('/l/metro?season=Spring%202026');
  });

  it('should say only that the season has not started when nothing was played', () => {
    render(<NotStartedNote slug="metro" season="Fall 2026" latestPlayed={null} />);
    expect(screen.getByRole('status').textContent).toBe("Fall 2026 hasn't started yet.");
  });

  it('should sit after the standings, else the hero, else lead the page', () => {
    expect(notStartedNoteAfter(['hero', 'standings', 'leaders'])).toBe('standings');
    expect(notStartedNoteAfter(['hero', 'leaders'])).toBe('hero');
    expect(notStartedNoteAfter(['leaders', 'recent'])).toBeNull();
  });
});
