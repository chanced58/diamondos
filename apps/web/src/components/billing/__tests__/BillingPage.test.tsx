/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SubscriptionTier, type BillPrices } from '@baseball/shared';
import type { BillingPageData, BillingState } from '@/lib/services/billing/load-billing';
import { BillingPage } from '../BillingPage';
import type { StripeBillingSummary } from '@/lib/billing/stripe/account';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

const { FREE, STARTER, PRO, ALL_STAR } = SubscriptionTier;

// Team prices here are not the list's, so a card showing the wrong kind of price shows.
const PRICES: BillPrices = {
  perTeam: { [FREE]: 0, [STARTER]: 599, [PRO]: 799, [ALL_STAR]: 999 },
  league: {
    base: { [FREE]: 0, [STARTER]: 1999, [PRO]: 2999, [ALL_STAR]: 3999 },
    perTeam: { [FREE]: 0, [STARTER]: 199, [PRO]: 299, [ALL_STAR]: 399 },
  },
  perPlayer: 199,
};

function page(over: Partial<BillingPageData> = {}): BillingPageData {
  return {
    owner: { type: 'organization', id: 'org-1', name: 'Riverside Baseball', slug: 'riverside' },
    readOnly: false,
    state: { kind: 'free' },
    current: { tier: FREE, period: 'monthly', playerProfiles: false },
    teams: { counted: 12, list: [] },
    players: 140,
    playerProGraceDays: null,
    prices: PRICES,
    ...over,
  };
}

function team(state: BillingState, tier: SubscriptionTier, over: Partial<BillingPageData> = {}): BillingPageData {
  return page({
    owner: { type: 'team', id: 'team-1', name: 'Lions', slug: null },
    teams: { counted: 1, list: [] },
    players: 9,
    state,
    current: { tier, period: 'monthly', playerProfiles: false },
    ...over,
  });
}

const show = (data: BillingPageData) =>
  render(<BillingPage data={data} basePath="/billing" backHref="/back" backLabel="Team Admin" />);

const card = (name: string): HTMLElement => {
  const heading = screen.getByRole('heading', { level: 3, name });
  const item = heading.closest('li');
  if (!item) throw new Error(`No card for ${name}`);
  return item;
};
const yourPlan = (): string => screen.getByRole('region', { name: 'Your plan' }).textContent ?? '';
const reviewLinks = (): HTMLAnchorElement[] =>
  screen.queryAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/billing/change')) as HTMLAnchorElement[];
const toYearly = () => fireEvent.click(screen.getByRole('radio', { name: 'Yearly' }));

const stripe: StripeBillingSummary = {
  status: 'active', hasSubscription: true, pendingCheckout: false, periodEnd: null,
  cancelAt: null, cancelAtPeriodEnd: false, scheduledPlan: null, scheduleActive: false,
  invoices: [], invoicesUnavailable: false,
};

test('a scheduled Stripe change hides other plan offers and lets the coach undo it', () => {
  show(team({ kind: 'stripe' }, PRO, { stripe: { ...stripe, scheduledPlan: { tier: STARTER, effectiveAt: '2030-01-01' }, scheduleActive: true } }));
  expect(reviewLinks()).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Keep Pro' })).toBeTruthy();
});

test('an unpaid Stripe subscription can be canceled even when the team is Free', () => {
  show(team({ kind: 'free' }, FREE, { stripe: { ...stripe, status: 'unpaid' } }));
  expect(screen.getByRole('button', { name: 'Cancel Stripe subscription' })).toBeTruthy();
  expect(reviewLinks()).toHaveLength(0);
});

test('the checkout success return replaces resume and cancel options with activation status', () => {
  const data = team({ kind: 'free' }, FREE, { stripe: { ...stripe, status: 'checkout_pending', hasSubscription: false, pendingCheckout: true } });
  render(<BillingPage data={data} basePath="/billing" backHref="/back" backLabel="Team Admin" checkoutSuccess />);
  expect(screen.getByRole('status').textContent).toContain('Confirming your payment with Stripe');
  expect(screen.queryByRole('button', { name: 'Cancel checkout' })).toBeNull();
  expect(reviewLinks()).toHaveLength(0);
});

test('a failed checkout reconciliation gives the coach a payment confirmation retry', () => {
  const data = team({ kind: 'free' }, FREE, { stripe: { ...stripe, status: 'incomplete' } });
  render(<BillingPage data={data} basePath="/billing" backHref="/back" backLabel="Team Admin" checkoutSuccess checkoutReconciliationFailed />);
  expect(screen.getByRole('alert').textContent).toContain('confirm your payment');
  expect(screen.getByRole('button', { name: 'Retry payment confirmation' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel Stripe subscription' })).toBeNull();
});

describe('BillingPage', () => {
  it('should total the bill for the teams, and for a year once Yearly is chosen', () => {
    show(page());
    expect(card('Pro').textContent).toContain('$29.99 base + $2.99 per team, per month');
    expect(card('Pro').textContent).toContain('12 × $2.99');
    expect(card('Pro').textContent).toContain('$65.87 per month');
    expect(card('Starter').textContent).toContain('$19.99 base + $1.99 per team, per month');
    expect(card('Starter').textContent).toContain('$43.87 per month');
    // The base fee is charged once, so its line has no quantity.
    expect(card('Starter').textContent).toContain('League base fee $19.99');
    expect(card('Starter').textContent).not.toContain('1 ×');

    toYearly();
    expect(card('Pro').textContent).toContain('$359.88 base + $35.88 per team, per year');
    expect(card('Pro').textContent).toContain('12 × $35.88');
    expect(card('Pro').textContent).toContain('$790.44 per year');
  });

  it("should price a team's plans per team, with no base fee", () => {
    show(team({ kind: 'free' }, FREE));
    expect(card('Starter').textContent).toContain('$5.99 per team, per month');
    expect(card('Starter').textContent).not.toContain('base');
  });

  it('should offer each paid plan from Free, with the plan, period and players in every link', () => {
    show(page());
    expect(yourPlan()).toContain('Free');
    expect(within(card('Free')).getByText('Current plan')).toBeTruthy();
    expect(within(card('Free')).queryByRole('link')).toBeNull();
    expect(within(card('Starter')).getByRole('link', { name: 'Review change to Starter' }).getAttribute('href')).toBe(
      '/billing/change?plan=starter&period=monthly&players=off',
    );
    toYearly();
    expect(within(card('Pro')).getByRole('link', { name: 'Review change to Pro' }).getAttribute('href')).toBe(
      '/billing/change?plan=pro&period=yearly&players=off',
    );
    expect(within(card('All-Star')).getByRole('link', { name: 'Review change to All-Star' }).getAttribute('href')).toBe(
      '/billing/change?plan=all_star&period=yearly&players=off',
    );
    expect(screen.getByRole('link', { name: 'Review All-Star with player profiles' }).getAttribute('href')).toBe(
      '/billing/change?plan=all_star&period=yearly&players=on',
    );
    expect(reviewLinks()).toHaveLength(4);
    for (const link of reviewLinks()) {
      expect(link.getAttribute('href')).toMatch(/\?plan=(free|starter|pro|all_star)&period=(monthly|yearly)&players=(on|off)$/);
    }
  });

  it('should offer a covered team only a plan above the one its league gives', () => {
    show(team({ kind: 'covered', by: 'Valley League', tier: STARTER }, STARTER));
    expect(yourPlan()).toContain("Your plan comes from Valley League, so there's nothing for you to pay.");
    expect(within(card('Starter')).queryByRole('link')).toBeNull();
    expect(card('Starter').textContent).toBe('StarterCurrent planIncluded with Valley League');
    expect(within(card('Pro')).getByRole('link', { name: 'Review change to Pro' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 3, name: 'Free' })).toBeNull();
  });

  it('should offer a team its league gives Pro only All-Star', () => {
    show(team({ kind: 'covered', by: 'Valley League', tier: PRO }, PRO));
    expect(reviewLinks().map((a) => a.getAttribute('href'))).toEqual([
      '/billing/change?plan=all_star&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=on',
    ]);
  });

  it('should say a hand-set plan is managed, and only show what a change would do', () => {
    show(page({ state: { kind: 'managed' }, current: { tier: ALL_STAR, period: 'monthly', playerProfiles: true } }));
    expect(yourPlan()).toContain('All-Star');
    expect(yourPlan()).toContain('with player profiles');
    expect(yourPlan()).toContain('This plan is managed by InningLink. Contact us to change it.');
    // Hand-set prices vary, so only the other plans show the list price.
    expect(card('All-Star').textContent).toBe('All-StarCurrent planYour price was set with InningLink.');
    expect(card('Starter').textContent).toContain('$43.87 per month');
    expect(screen.getByRole('region', { name: 'Player profiles' }).textContent).toContain('Your plan includes them.');
    expect(screen.getByRole('region', { name: 'Player profiles' }).textContent).not.toContain('$');
    expect(screen.getByRole('link', { name: 'Contact us' }).getAttribute('href')).toBe('/contact');

    expect(screen.queryByRole('link', { name: /review|switch/i })).toBeNull();
    toYearly();
    expect(screen.queryByRole('link', { name: /review|switch/i })).toBeNull();
    expect(within(card('All-Star')).queryByRole('link')).toBeNull();
    expect(screen.getByRole('link', { name: 'See what changes on Starter' }).getAttribute('href')).toBe(
      '/billing/change?plan=starter&period=yearly&players=on',
    );
    // A hand-set plan has no billing period of its own to switch.
    expect(screen.getByRole('link', { name: 'See what changes without player profiles' }).getAttribute('href')).toBe(
      '/billing/change?plan=all_star&period=monthly&players=off',
    );
  });

  it('should show a platform admin the plan with no change button or contact link', () => {
    show(page({ readOnly: true }));
    expect(screen.getByText(/viewing this as a platform admin/i)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /review|switch|contact/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'See what changes on Pro' })).toBeTruthy();
  });

  describe('player profiles', () => {
    const profiles = (): HTMLElement => screen.getByRole('region', { name: 'Player profiles' });
    const league = { by: 'Riverside Baseball', via: 'Valley League', tier: ALL_STAR };

    it.each<[string, BillingState]>([
      ['covered', { kind: 'covered', ...league }],
      ['managed', { kind: 'managed', fallback: league }],
      ['trial', { kind: 'trial', endsAt: null, fallback: league }],
    ])("should be the league's to add for a %s team whose league gives All-Star", (_name, state) => {
      show(team(state, ALL_STAR));
      expect(profiles().textContent).toContain("Riverside Baseball (Valley League's organization) can add player profiles to its plan.");
      expect(profiles().textContent).not.toMatch(/\$|Needs the All-Star plan/);
      expect(within(profiles()).queryByRole('link')).toBeNull();
    });

    it.each([STARTER, PRO])('should still be for sale with All-Star to a team whose league gives %s', (tier) => {
      show(team({ kind: 'covered', ...league, tier }, tier));
      expect(profiles().textContent).toContain('Needs the All-Star plan.');
      expect(profiles().textContent).toContain('$1.99 per player, per month.');
      expect(within(profiles()).getByRole('link', { name: 'Review All-Star with player profiles' })).toBeTruthy();
    });

    it('should read as included on a trial that has them, not as a price with nothing to click', () => {
      show(team({ kind: 'trial', endsAt: null, fallback: league }, ALL_STAR, { current: { tier: ALL_STAR, period: 'monthly', playerProfiles: true } }));
      expect(profiles().textContent).toContain('Your plan includes them.');
      expect(profiles().textContent).not.toContain('$');
    });

    it('should say they need All-Star only below All-Star', () => {
      for (const data of [page(), team({ kind: 'managed' }, STARTER), team({ kind: 'managed' }, PRO)]) {
        const view = show(data);
        expect(profiles().textContent).toContain('Needs the All-Star plan.');
        expect(profiles().textContent).toContain('$1.99 per player, per month.');
        view.unmount();
      }
      for (const data of [team({ kind: 'managed' }, ALL_STAR), page({ state: { kind: 'managed' }, current: { tier: ALL_STAR, period: 'monthly', playerProfiles: false } })]) {
        const view = show(data);
        expect(profiles().textContent).not.toContain('Needs the All-Star plan');
        expect(profiles().textContent).toContain('$1.99 per player, per month.');
        view.unmount();
      }
    });
  });

  it.each([
    ['2027-01-30T12:00:00Z', 'Trial end date: January 31, 2027.'],
    // Still January 31 in the United States.
    ['2027-02-01T05:00:00Z', 'Trial end date: January 31, 2027.'],
    ['2027-02-01T12:00:00Z', 'Trial end date was January 31, 2027.'],
  ])('should give the trial end date at %s as "%s"', (now, sentence) => {
    jest.useFakeTimers().setSystemTime(new Date(now));
    show(team({ kind: 'trial', endsAt: '2027-01-31T00:00:00Z' }, PRO));
    expect(yourPlan()).toContain(sentence);
    jest.useRealTimers();
  });

  it('should show a trial its end date and offer paid plans only', () => {
    show(team({ kind: 'trial', endsAt: '2999-01-31T00:00:00Z' }, ALL_STAR));
    expect(yourPlan()).toContain('Trial end date: January 31, 2999.');
    expect(screen.queryByRole('heading', { level: 3, name: 'Free' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Review change to Starter' })).toBeTruthy();
    expect(within(card('All-Star')).getByRole('link', { name: 'Review change to All-Star' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Review adding player profiles' })).toBeTruthy();
    toYearly();
    expect(within(card('All-Star')).getByRole('link', { name: 'Review change to All-Star' }).getAttribute('href')).toBe(
      '/billing/change?plan=all_star&period=yearly&players=off',
    );
  });

  it("should give a team held back by its own Free record one button, its league's plan", () => {
    show(team({ kind: 'held_back', by: 'Valley League', tier: PRO, canUseLeaguePlan: true }, FREE));
    expect(yourPlan()).toContain('Valley League already gives you Pro. Your own Free plan is holding you back.');
    expect(reviewLinks().map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ["Use Valley League's plan", '/billing/change?plan=free&period=monthly&players=off'],
    ]);
    expect(screen.queryByRole('region', { name: 'Player profiles' })).toBeNull();
  });

  it('should show Starter to a tournament team its own Free record holds back, and name that record as Free', () => {
    show(team({ kind: 'held_back', by: 'Valley League', tier: PRO, canUseLeaguePlan: true }, STARTER));
    expect(yourPlan()).toMatch(/^Your planStarter/);
    expect(yourPlan()).toContain('Valley League already gives you Pro. Your own Free plan is holding you back.');
    expect(reviewLinks().map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ["Use Valley League's plan", '/billing/change?plan=free&period=monthly&players=off'],
    ]);
  });

  it('should not quote a covered team the player profiles its plan already includes', () => {
    show({
      ...team({ kind: 'covered', by: 'Valley League', tier: STARTER }, STARTER),
      current: { tier: STARTER, period: 'monthly', playerProfiles: true },
      playerProfilesFrom: 'Valley League',
    });
    expect(card('Pro').textContent).toContain('$7.99 per team, per month');
    expect(card('Pro').textContent).not.toContain('$25.90');
    expect(reviewLinks().map((a) => a.getAttribute('href'))).toEqual([
      '/billing/change?plan=pro&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=off',
    ]);
    const profiles = screen.getByRole('region', { name: 'Player profiles' }).textContent;
    expect(profiles).toContain("Valley League's plan already includes them.");
    expect(profiles).not.toMatch(/\$1\.99|Needs the All-Star plan/);
  });

  it.each<[string, BillingState, SubscriptionTier]>([
    ['free', { kind: 'free' }, FREE],
    ['managed', { kind: 'managed' }, ALL_STAR],
    ['trial', { kind: 'trial', endsAt: null }, ALL_STAR],
    ['held back', { kind: 'held_back', by: 'Valley League', tier: PRO, canUseLeaguePlan: true }, FREE],
  ])("should say another plan includes player profiles for a %s team, and not sell them", (_name, state, tier) => {
    show(team(state, tier, { playerProfilesFrom: 'Valley League' }));
    const profiles = screen.getByRole('region', { name: 'Player profiles' });
    expect(profiles.textContent).toContain("Valley League's plan already includes them.");
    expect(profiles.textContent).not.toMatch(/\$|Needs the All-Star plan/);
    expect(within(profiles).queryByRole('link')).toBeNull();
    for (const link of reviewLinks()) expect(link.getAttribute('href')).toMatch(/players=off$/);
  });

  it('should still let a team with its own player profiles look at dropping them', () => {
    const current = { tier: ALL_STAR, period: 'monthly', playerProfiles: true } as const;
    show(team({ kind: 'managed' }, ALL_STAR, { current, playerProfilesFrom: 'Valley League' }));
    expect(screen.getByRole('link', { name: 'See what changes without player profiles' })).toBeTruthy();
  });

  it('should offer a trial only plans above the one its league gives', () => {
    const fallback = { by: 'Valley League', tier: STARTER };
    const { unmount } = show(team({ kind: 'trial', endsAt: null, fallback }, STARTER));
    expect(within(card('Starter')).queryByRole('link')).toBeNull();
    expect(card('Starter').textContent).not.toContain('$');
    expect(screen.getByRole('link', { name: 'Review change to Pro' })).toBeTruthy();
    expect(yourPlan()).toContain("Valley League's plan (Starter) covers your team without it.");
    unmount();
    show(team({ kind: 'trial', endsAt: null, fallback: { ...fallback, tier: PRO } }, PRO));
    expect(reviewLinks().map((a) => a.getAttribute('href'))).toEqual([
      '/billing/change?plan=all_star&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=on',
    ]);
    expect(yourPlan()).toContain('A paid plan replaces the trial.');
  });

  it('should not say a paid plan replaces the trial when the league already gives All-Star', () => {
    const fallback = { by: 'Valley League', tier: ALL_STAR };
    show(team({ kind: 'trial', endsAt: null, fallback }, ALL_STAR));
    expect(yourPlan()).toContain("Valley League's plan (All-Star) covers your team without it.");
    expect(yourPlan()).not.toContain('A paid plan replaces the trial.');
  });

  it('should show a hand-set plan only what is above its league plan, and ending it', () => {
    show(team({ kind: 'managed', fallback: { by: 'Valley League', tier: PRO } }, PRO));
    expect(screen.queryByRole('heading', { level: 3, name: 'Starter' })).toBeNull();
    expect(reviewLinks().map((a) => a.getAttribute('href'))).toEqual([
      '/billing/change?plan=free&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=on',
    ]);
  });

  it('should offer a team its tournament gives Starter the plans above it', () => {
    show(team({ kind: 'covered', by: 'July Cup', tier: STARTER }, STARTER));
    expect(yourPlan()).toContain("Your plan comes from July Cup, so there's nothing for you to pay.");
    expect(card('Starter').textContent).toBe('StarterCurrent planIncluded with July Cup');
    expect(screen.queryByRole('heading', { level: 3, name: 'Free' })).toBeNull();
    expect(reviewLinks().map((a) => a.getAttribute('href'))).toEqual([
      '/billing/change?plan=pro&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=off',
      '/billing/change?plan=all_star&period=monthly&players=on',
    ]);
  });

  it('should not speak of a plan of the tournament a team falls back to, which has none', () => {
    const fallback = { by: 'July Cup', tier: STARTER, fromTournament: true } as const;
    const { unmount } = show(team({ kind: 'managed', fallback }, PRO));
    expect(card('Free').textContent).toContain('Your team would go to Starter from July Cup.');
    unmount();
    show(team({ kind: 'trial', endsAt: null, fallback }, PRO));
    expect(yourPlan()).toContain('Starter from July Cup covers your team without it.');
  });

  it('should name the organization that pays, with the league the team knows it by', () => {
    const paid = { by: 'Riverside Baseball', via: 'Valley League', tier: PRO };
    const { unmount } = show(team({ kind: 'covered', ...paid, tier: STARTER }, STARTER));
    expect(yourPlan()).toContain("Your plan comes from Riverside Baseball (Valley League's organization), so there's nothing for you to pay.");
    expect(card('Starter').textContent).toContain('Included with Riverside Baseball');
    unmount();
    show(team({ kind: 'held_back', ...paid, canUseLeaguePlan: true }, FREE));
    expect(yourPlan()).toContain("Riverside Baseball (Valley League's organization) already gives you Pro.");
    expect(screen.getByRole('link', { name: "Use Riverside Baseball's plan" })).toBeTruthy();
  });

  it("should say on the Free card that the team would go to its league's plan", () => {
    const fallback = { by: 'Riverside Baseball', via: 'Valley League', tier: STARTER };
    const { unmount } = show(team({ kind: 'managed', fallback }, PRO));
    expect(card('Free').textContent).toContain("Your team would go to Riverside Baseball's plan (Starter).");
    expect(card('Pro').textContent).not.toContain('would go to');
    unmount();
    show(team({ kind: 'managed' }, PRO));
    expect(card('Free').textContent).not.toContain('would go to');
  });

  it('should send a team held back by its own paid plan to InningLink', () => {
    show(team({ kind: 'held_back', by: 'Valley League', tier: PRO, canUseLeaguePlan: false }, STARTER));
    expect(yourPlan()).toContain('Your own Starter plan is holding you back.');
    expect(yourPlan()).toContain("Contact us to switch to Valley League's plan.");
    expect(reviewLinks()).toEqual([]);
  });

  it("should list the teams the bill counts, and why the others aren't", () => {
    show(
      page({
        teams: {
          counted: 1,
          list: [
            { id: 'a', name: 'Aces', leagueId: 'l1', leagueName: 'Minors', counted: true, reason: null },
            { id: 'b', name: 'Bears', leagueId: 'l1', leagueName: 'Minors', counted: false, reason: 'own_plan' },
            { id: 'c', name: 'Colts', leagueId: 'l2', leagueName: 'Majors', counted: false, reason: 'league_plan' },
          ],
        },
      }),
    );
    const teams = screen.getByRole('region', { name: 'Teams' });
    expect(teams.textContent).toContain('1 team counts toward the bill.');
    const row = (name: string) => within(teams).getByText(name).closest('li')?.textContent;
    expect(row('Bears')).toContain('Not counted: has a plan of its own');
    expect(row('Colts')).toContain('Not counted: Majors has a plan of its own');
    expect(row('Aces')).not.toContain('Not counted');
  });

  it('should keep two leagues of one name apart', () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const list = ['a', 'b'].map((id) => ({ id, name: `Team ${id}`, leagueId: `l-${id}`, leagueName: 'Minors', counted: true, reason: null }));
    show(page({ teams: { counted: 2, list } }));
    const lists = within(screen.getByRole('region', { name: 'Teams' })).getAllByRole('list');
    expect(lists.map((item) => item.textContent)).toEqual(['Team a', 'Team b']);
    expect(screen.getAllByRole('heading', { level: 3, name: 'Minors' })).toHaveLength(2);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
  });

  it('should bill an organization with no teams for one, and say so', () => {
    show(page({ teams: { counted: 0, list: [] }, players: 0 }));
    expect(card('Pro').textContent).toContain('1 × $2.99');
    expect(screen.getByRole('region', { name: 'Teams' }).textContent).toContain('at least one team');
    expect(screen.getByRole('region', { name: 'Player profiles' }).textContent).toContain(
      'No players have a login yet on the teams your bill counts.',
    );
  });

  it('should send a plan with no price set to Contact us', () => {
    const unset = { [FREE]: 0, [STARTER]: null, [PRO]: null, [ALL_STAR]: null };
    show(page({ prices: { ...PRICES, league: { base: unset, perTeam: unset } } }));
    expect(within(card('Starter')).getByRole('link', { name: 'Contact us about Starter' }).getAttribute('href')).toBe('/contact?plan=league_starter');
    expect(within(card('Pro')).queryByRole('link', { name: /review/i })).toBeNull();
    expect(within(card('Pro')).getByRole('link', { name: 'Contact us about Pro' }).getAttribute('href')).toBe('/contact?plan=league_pro');
  });

  it('should send player profiles with no price set to Contact us', () => {
    const prices = { ...PRICES, perPlayer: null };
    const { unmount } = show(page({ prices }));
    expect(screen.getByRole('link', { name: 'Contact us about player profiles' }).getAttribute('href')).toBe('/contact?plan=league_all_star');
    expect(within(card('All-Star')).getByRole('link', { name: 'Review change to All-Star' })).toBeTruthy();
    unmount();
    // An All-Star plan that would carry player profiles can't be priced either.
    show(page({ prices, current: { tier: FREE, period: 'monthly', playerProfiles: true } }));
    expect(within(card('All-Star')).getByRole('link', { name: 'Contact us about All-Star' })).toBeTruthy();
  });
});
