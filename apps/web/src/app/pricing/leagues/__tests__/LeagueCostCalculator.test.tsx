/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LeagueCostCalculator } from '../LeagueCostCalculator';

afterEach(cleanup);

const countBox = () => screen.getByLabelText('Number of teams') as HTMLInputElement;
const type = (value: string) => fireEvent.change(countBox(), { target: { value } });
const totals = (container: HTMLElement) => container.textContent?.match(/\$[\d,]+\.\d\d/g) ?? [];

describe('LeagueCostCalculator', () => {
  it('should work out each plan for the number of teams', () => {
    const { container } = render(<LeagueCostCalculator />);
    expect(countBox().value).toBe('10');
    expect(totals(container)).toEqual(['$39.89', '$59.89', '$79.89']);
    type('22');
    expect(totals(container)).toEqual(['$63.77', '$95.77', '$127.77']);
    // Read out whole, so a changed total is never heard without its plan.
    expect(container.querySelector('dl')?.parentElement?.getAttribute('aria-atomic')).toBe('true');
  });

  it.each(['', '0', '-3', '2.5', '501', 'abc'])('should ask for a team count instead of a total for "%s"', (typed) => {
    const { container } = render(<LeagueCostCalculator />);
    type(typed);
    expect(container.textContent).not.toContain('$');
    expect(container.textContent).not.toContain('NaN');
    const message = screen.getByText('Enter 1 to 500 teams.');
    expect(message.getAttribute('aria-live')).toBe('polite');
    expect(countBox().getAttribute('aria-invalid')).toBe('true');
    expect(countBox().getAttribute('aria-describedby')).toBe(message.id);
  });
});
