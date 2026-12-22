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

  it('should show the name alone when the team has no logo', () => {
    const { container } = render(<TeamHeading name="Huskies" logoUrl={null} eyebrow="Metro League" />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('Metro League')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Huskies' })).toBeTruthy();
  });

  it('should show the mascot under a name that does not already say it', () => {
    const { rerender } = render(<TeamHeading name="Northside" logoUrl={null} mascot="Huskies" eyebrow="Team dashboard" />);
    expect(screen.getByText('Huskies')).toBeTruthy();
    rerender(<TeamHeading name="Northside Huskies" logoUrl={null} mascot="huskies" eyebrow="Team dashboard" />);
    expect(screen.queryByText('huskies')).toBeNull();
  });
});
