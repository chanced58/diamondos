/** @jest-environment jsdom */
import { cleanup, render, screen } from '@testing-library/react';
import { PLAN_PRICES } from '@/lib/pricing/prices';
import { PlanCard } from '../PlanCard';

afterEach(cleanup);

const plan = { name: 'Pro', tagline: '', buildsOn: null, highlights: [], ctaLabel: 'Contact us', ctaHref: '/contact' };

describe('PlanCard', () => {
  it("should show the page's own label on the featured plan only", () => {
    const { rerender } = render(<PlanCard plan={{ ...plan, featured: true }} prices={[PLAN_PRICES.pro]} featuredLabel="Recommended" />);
    expect(screen.getByText('Recommended')).toBeTruthy();
    expect(screen.queryByText('Most popular')).toBeNull();
    rerender(<PlanCard plan={{ ...plan, featured: false }} prices={[PLAN_PRICES.pro]} featuredLabel="Recommended" />);
    expect(screen.queryByText('Recommended')).toBeNull();
  });
});
