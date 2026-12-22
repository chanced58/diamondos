/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { TeamHeading } from '../TeamHeading';

describe('TeamHeading', () => {
  it('should show the team logo large on a logo chip beside the name', () => {
    const { container } = render(
      <TeamHeading name="Huskies" logoUrl="https://cdn.example.com/huskies.png" eyebrow="Team dashboard" />,
    );
    const logo = container.querySelector('img.logo-chip');
    expect(logo?.getAttribute('src')).toBe('https://cdn.example.com/huskies.png');
    expect(logo?.className).toContain('sm:h-32');
    expect(screen.getByRole('heading', { level: 1, name: 'Huskies' })).toBeTruthy();
  });

  it('should show the team initials when it has no logo', () => {
    const { container } = render(<TeamHeading name="Huskies" logoUrl={null} eyebrow="Metro League" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-team-initials]')?.textContent).toBe('HU');
    expect(screen.getByText('Metro League')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Huskies' })).toBeTruthy();
  });

  it('should show the mascot under a name that does not already say it', () => {
    const { rerender } = render(<TeamHeading name="Northside" logoUrl={null} mascot="Huskies" eyebrow="Team dashboard" />);
    expect(screen.getByText('Huskies')).toBeTruthy();
    rerender(<TeamHeading name="Northside Huskies" logoUrl={null} mascot="huskies" eyebrow="Team dashboard" />);
    expect(screen.queryByText('huskies')).toBeNull();
  });

  it('should match the mascot against whole words of the name only', () => {
    const { rerender } = render(<TeamHeading name="Ramsey High" logoUrl={null} mascot="Rams" eyebrow="Team dashboard" />);
    expect(screen.getByText('Rams')).toBeTruthy();
    rerender(<TeamHeading name="Ramsey High Rams" logoUrl={null} mascot="Rams" eyebrow="Team dashboard" />);
    expect(screen.queryByText('Rams')).toBeNull();
    rerender(<TeamHeading name="Central Red-Hawks (JV)" logoUrl={null} mascot="Red Hawks" eyebrow="Team dashboard" />);
    expect(screen.queryByText('Red Hawks')).toBeNull();
  });
});
