/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Feature, SubscriptionTier } from '@baseball/shared';
import type { PlanChangeReviewData } from '@/lib/services/billing/preview-change';
import { PlanChangeReview } from '../PlanChangeReview';

const mockApply = jest.fn();
const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock('@/lib/billing/actions', () => ({ applyLeaguePlanAction: (...args: unknown[]) => mockApply(...args) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush, refresh: mockRefresh }) }));

const { FREE, STARTER, PRO } = SubscriptionTier;
const spray = { feature: Feature.SPRAY_CHARTS, label: 'Spray charts', text: "Hit location can't be recorded.", data: 'Locations are kept.' };
const push = { feature: Feature.PUSH_NOTIFICATIONS, label: 'Push notifications', text: 'Reminders stop.', data: null };

function review(over: Partial<PlanChangeReviewData> = {}): PlanChangeReviewData {
  return {
    owner: { type: 'organization', id: 'org-1', name: 'Riverside Baseball', slug: 'riverside' },
    readOnly: false,
    from: { tier: PRO, period: 'monthly', playerProfiles: false },
    to: { tier: STARTER, period: 'monthly', playerProfiles: false },
    kind: 'downgrade',
    takesEffect: 'period_end',
    gains: [],
    losses: [spray, push],
    keeps: ['Roster', 'Schedule'],
    affected: { names: ['Minors', 'Aces'], total: 14, unaffected: 2 },
    playersLosing: null,
    playerProfilesEnd: false,
    playerProfilesFrom: null,
    onTrial: false,
    isManaged: false,
    fallback: null,
    bill: { lines: [{ kind: 'teams', label: 'Teams', quantity: 12, unitCents: 599, totalCents: 7188 }], totalCents: 7188 },
    leaguePlan: null,
    unavailable: null,
    confirmation: null,
    ...over,
  };
}

const upgrade: Partial<PlanChangeReviewData> = {
  kind: 'upgrade',
  takesEffect: 'on_payment',
  from: { tier: STARTER, period: 'monthly', playerProfiles: false },
  to: { tier: PRO, period: 'monthly', playerProfiles: false },
  gains: [spray],
  losses: [],
};
const leaguePlan: Partial<PlanChangeReviewData> = {
  owner: { type: 'team', id: 'team-1', name: 'Lions', slug: null },
  kind: 'use_league_plan',
  takesEffect: 'now',
  from: { tier: FREE, period: 'monthly', playerProfiles: false },
  to: { tier: FREE, period: 'monthly', playerProfiles: false },
  gains: [spray],
  losses: [],
  affected: { names: [], total: 0, unaffected: 0 },
  bill: { lines: [], totalCents: 0 },
  leaguePlan: 'Valley League',
  confirmation: 'reviewed-code',
};

const show = (over: Partial<PlanChangeReviewData> = {}) =>
  render(<PlanChangeReview review={review(over)} billingHref="/billing" />);
const headings = (): Array<string | null> => screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent);
const section = (name: string): string => screen.getByRole('region', { name }).textContent ?? '';
const tick = () => fireEvent.click(screen.getByRole('checkbox', { name: /I understand what changes/ }));

beforeEach(() => jest.clearAllMocks());

describe('PlanChangeReview', () => {
  it("should show the sections in the spec's order", () => {
    show({ gains: [push], playersLosing: { timing: 'later', count: 140, graceDays: 30 } });
    expect(headings()).toEqual([
      'What changes, and when',
      'You gain',
      'You lose',
      'You keep',
      'What happens to your data',
      'Who else is affected',
      'Billing',
    ]);
    expect(section('What changes, and when')).toContain('Pro');
    expect(section('What changes, and when')).toContain('Starter');
    expect(section('What changes, and when')).toContain('At the end of the paid period');
    expect(section('What happens to your data')).toContain('Spray charts');
    expect(section('What happens to your data')).not.toContain('Push notifications');
  });

  it('should keep a downgrade disabled until "I understand what changes" is ticked', () => {
    show();
    const disabled = screen.getByRole('button', { name: 'Contact us to continue' }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    expect(screen.queryByRole('link', { name: 'Contact us to continue' })).toBeNull();
    expect((screen.getByRole('checkbox') as HTMLInputElement).required).toBe(true);

    tick();
    expect(screen.getByRole('link', { name: 'Contact us to continue' }).getAttribute('href')).toBe('/contact?plan=league_starter');
    expect(screen.queryByRole('button', { name: 'Contact us to continue' })).toBeNull();
    tick();
    expect(screen.queryByRole('link', { name: 'Contact us to continue' })).toBeNull();
  });

  it('should ask nothing of an upgrade', () => {
    show(upgrade);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('link', { name: 'Contact us to continue' }).getAttribute('href')).toBe('/contact?plan=league_pro');
    expect(screen.getByRole('link', { name: 'Keep current plan' }).getAttribute('href')).toBe('/billing');
  });

  it("should ask about a team plan from a team's review", () => {
    show({ ...upgrade, owner: { type: 'team', id: 'team-1', name: 'Lions', slug: null } });
    expect(screen.getByRole('link', { name: 'Contact us to continue' }).getAttribute('href')).toBe('/contact?plan=pro');
  });

  it.each([
    ['a loss', { losses: [push] }],
    ['a player losing Player Pro', { playersLosing: { timing: 'later' as const, count: 1, graceDays: 30 } }],
  ])('should require the tick for an upgrade with %s', (_name, over) => {
    show({ ...upgrade, ...over });
    expect((screen.getByRole('button', { name: 'Contact us to continue' }) as HTMLButtonElement).disabled).toBe(true);
    tick();
    expect(screen.getByRole('link', { name: 'Contact us to continue' })).toBeTruthy();
  });

  it('should link a cancellation to the plain contact page', () => {
    show({ kind: 'cancel', to: { tier: FREE, period: 'monthly', playerProfiles: false }, bill: { lines: [], totalCents: 0 } });
    tick();
    expect(screen.getByRole('link', { name: 'Contact us to continue' }).getAttribute('href')).toBe('/contact');
    expect(section('Billing')).toContain('$0.00');
  });

  it("should show only the reason when the change can't be made", () => {
    show({ unavailable: "End these leagues' own plans first: Minors.", losses: [], keeps: [], bill: null });
    expect(screen.getByText("End these leagues' own plans first: Minors.")).toBeTruthy();
    expect(headings()).toEqual([]);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText('Contact us to continue')).toBeNull();
    expect(screen.queryByText('Nothing changes for your features.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Contact us' }).getAttribute('href')).toBe('/contact?plan=league_starter');
    expect(screen.getByRole('link', { name: 'Back to billing' }).getAttribute('href')).toBe('/billing');
  });

  const monthly = { tier: PRO, period: 'monthly', playerProfiles: false } as const;
  const yearly = { ...monthly, period: 'yearly' } as const;
  it.each<[string, Partial<PlanChangeReviewData>, string, string]>([
    ['Free to paid, monthly', { ...upgrade, kind: 'subscribe', from: { ...monthly, tier: FREE }, to: monthly }, 'When payment succeeds', 'The full period now, then every month until cancelled.'],
    ['Free to paid, yearly', { ...upgrade, kind: 'subscribe', from: { ...monthly, tier: FREE }, to: yearly }, 'When payment succeeds', 'The full period now, then every year until cancelled.'],
    ['a trial bought by the year', { ...upgrade, kind: 'subscribe', from: monthly, to: yearly }, 'When payment succeeds', 'The full period now, then every year until cancelled.'],
    ['Starter to Pro', upgrade, 'When payment succeeds', 'The difference for the rest of this period now.'],
    ['adding player profiles', { ...upgrade, from: monthly, to: { ...monthly, playerProfiles: true } }, 'When payment succeeds', 'The difference for the rest of this period now.'],
    ['Pro to Starter', {}, 'At the end of the paid period', "Nothing now, no refund. The new price starts when the period you've paid for ends."],
    ['removing player profiles', { from: { ...monthly, playerProfiles: true }, to: monthly }, 'At the end of the paid period', "Nothing now, no refund. The new price starts when the period you've paid for ends."],
    ['paid to Free', { kind: 'cancel', to: { ...monthly, tier: FREE } }, 'At the end of the paid period', 'No refund, no more charges.'],
    ['monthly to yearly', { ...upgrade, from: monthly, to: yearly }, 'When payment succeeds', 'The yearly price now, less the unused part of this month.'],
    ['yearly to monthly', { from: yearly, to: monthly }, 'At the end of the paid year', "Nothing now. Monthly charges start when the period you've paid for ends."],
    ['a trial ended', { kind: 'cancel', onTrial: true, takesEffect: 'by_us', to: { ...monthly, tier: FREE } }, 'When InningLink makes the change', "You haven't paid for this trial, so there's nothing to refund and nothing more to pay."],
    ["the team's own plan ended for its league's", { kind: 'cancel', to: { ...monthly, tier: FREE }, fallback: { by: 'Riverside', tier: STARTER } }, "Riverside's plan (Starter)", "No refund, no more charges. Riverside's plan covers your team from then on."],
    ["the league's plan", leaguePlan, 'Right away', "Nothing to pay. Valley League's plan covers your team."],
  ])('should say when %s takes effect and what is charged', (_name, over, when, billing) => {
    show(over);
    expect(section('What changes, and when')).toContain(when);
    expect(section('Billing')).toContain(billing);
  });

  describe('for a plan set by hand', () => {
    const managed: Partial<PlanChangeReviewData> = { isManaged: true, takesEffect: 'by_us', bill: null };
    const NEW_PRICE = 'Your price was set with InningLink. Contact us for the new price.';
    const PAID = "Contact us about anything you've already paid.";
    const toFree = { kind: 'cancel', to: { ...monthly, tier: FREE } } as const;

    it.each<[string, Partial<PlanChangeReviewData>, string]>([
      ['a downgrade', {}, NEW_PRICE],
      ['an upgrade', { kind: 'upgrade', from: { ...monthly, tier: STARTER }, to: monthly }, NEW_PRICE],
      ['paying by the year', { kind: 'upgrade', from: monthly, to: yearly }, NEW_PRICE],
      ['dropping player profiles', { from: { ...monthly, playerProfiles: true }, to: monthly }, NEW_PRICE],
      ['Free', toFree, `There's nothing to pay on the Free plan. ${PAID}`],
      [
        "its league's plan",
        { ...toFree, fallback: { by: 'Riverside', tier: STARTER } },
        `Riverside's plan covers your team from then on, so there's nothing more for you to pay. ${PAID}`,
      ],
    ])('should say only what is known about %s', (_name, over, billing) => {
      show({ ...managed, ...over });
      expect(section('Billing')).toBe(`Billing${billing}`);
      expect(section('What changes, and when')).toContain('When InningLink makes the change');
    });

    it('should name a period only when a year was asked for, since none is on record', () => {
      const { unmount } = show(managed);
      expect(section('What changes, and when')).not.toMatch(/monthly|yearly/);
      unmount();
      show({ ...managed, kind: 'upgrade', from: monthly, to: yearly });
      expect(section('What changes, and when')).toContain('Pro, yearly');
      expect(section('What changes, and when')).not.toContain('monthly');
    });
  });

  it('should itemize the new bill, and say when a price is missing', () => {
    const { unmount } = show({
      ...upgrade,
      bill: {
        lines: [
          { kind: 'teams', label: 'Teams', quantity: 12, unitCents: 799, totalCents: 9588 },
          { kind: 'players', label: 'Player profiles', quantity: 140, unitCents: 199, totalCents: 27860 },
        ],
        totalCents: 37448,
      },
    });
    for (const text of ['12 × $7.99', '$95.88', '140 × $1.99', '$278.60', '$374.48 per month']) {
      expect(section('Billing')).toContain(text);
    }
    unmount();
    show({ ...upgrade, bill: null });
    expect(section('Billing')).toContain('Contact us for the price.');
  });

  it('should say nothing changes for a switch of period, without empty lists', () => {
    show({ ...upgrade, from: monthly, to: yearly, gains: [], affected: { names: [], total: 0, unaffected: 0 } });
    expect(screen.getByText('Nothing changes for your features.')).toBeTruthy();
    expect(headings()).toEqual(['What changes, and when', 'You keep', 'Billing']);
    expect(section('What changes, and when')).toContain('Pro, monthly');
    expect(section('What changes, and when')).toContain('Pro, yearly');
  });

  it.each([
    ['a plan it paid for', {}, "No refund, no more charges. July Cup gives your team Starter from then on."],
    ['a plan set by hand', { isManaged: true, bill: null }, "July Cup gives your team Starter from then on, so there's nothing more for you to pay."],
  ])('should say what its tournament gives the team once it ends %s', (_name, over, billing) => {
    const fallback = { by: 'July Cup', tier: STARTER, fromTournament: true } as const;
    show({ kind: 'cancel', from: { tier: PRO, period: 'monthly', playerProfiles: false }, to: { tier: FREE, period: 'monthly', playerProfiles: false }, fallback, ...over });
    expect(section('What changes, and when')).toContain('Starter from July Cup');
    expect(section('Billing')).toContain(billing);
    expect(document.body.textContent).not.toContain("July Cup's plan");
  });

  it('should say how many players lose Player Pro, and for how long they keep it', () => {
    const { unmount } = show({ losses: [], playersLosing: { timing: 'later', count: 140, graceDays: 30 } });
    expect(section('You lose')).toContain('140 players lose Player Pro. They keep it for 30 days after the change takes effect');
    expect(section('What happens to your data')).toContain('Profiles, highlights and photos are kept.');
    expect(screen.queryByText('Nothing changes for your features.')).toBeNull();
    unmount();
    show({ losses: [], playersLosing: { timing: 'later', count: 1, graceDays: 0 } });
    expect(section('You lose')).toContain('1 player loses Player Pro as soon as the change takes effect');
  });

  it.each<[string, Partial<PlanChangeReviewData['playersLosing']>, string]>([
    ['all right away', { count: 2, rightAway: 2, graceUntil: null }, '2 players lose Player Pro right away, and their public profile pages stop showing.'],
    [
      'all with grace to one date',
      { count: 1, rightAway: 0, graceUntil: { earliest: '2027-01-20T15:00:00+00:00', latest: '2027-01-20T18:00:00+00:00' } },
      '1 player loses Player Pro. They keep it until January 20, 2027, then their public profile pages stop showing.',
    ],
    [
      'some right away, the rest with grace to several dates',
      { count: 3, rightAway: 1, graceUntil: { earliest: '2027-01-20T15:00:00+00:00', latest: '2027-02-02T15:00:00+00:00' } },
      '3 players lose Player Pro: 1 right away, and 2 keep it until between January 20, 2027 and February 2, 2027. Then their public profile pages stop showing.',
    ],
  ])('should say who loses Player Pro right away in a change made now: %s', (_name, losing, text) => {
    show({ ...leaguePlan, playersLosing: { timing: 'now', ...losing } as PlanChangeReviewData['playersLosing'] });
    expect(section('You lose')).toContain(text);
  });

  it('should not call it "nothing" when the plan stops including player profiles but nobody loses Player Pro', () => {
    show({ losses: [], from: { ...monthly, playerProfiles: true }, to: monthly, playerProfilesEnd: true });
    expect(section('You lose')).toContain('No player loses Player Pro.');
    expect(screen.queryByText('Nothing changes for your features.')).toBeNull();
  });

  it('should not say a covered team loses or drops the player profiles it keeps', () => {
    const starter = { tier: STARTER, period: 'monthly', playerProfiles: true } as const;
    show({ ...upgrade, kind: 'subscribe', from: starter, to: monthly, leaguePlan: 'Valley League', playerProfilesFrom: 'Valley League', gains: [] });
    expect(section('What changes, and when')).toContain('Starter, with player profiles (from Valley League)');
    expect(section('What changes, and when')).toContain('Pro, monthly, with player profiles from Valley League');
    expect(screen.queryByRole('region', { name: 'You lose' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  describe("ending the team's own plan when its league covers it", () => {
    const ending: Partial<PlanChangeReviewData> = {
      ...leaguePlan,
      kind: 'cancel',
      takesEffect: 'period_end',
      from: monthly,
      gains: [],
      leaguePlan: null,
      fallback: { by: 'Valley League', tier: PRO },
    };

    it('should say nothing changes and ask for no tick when the league gives the same', () => {
      show(ending);
      expect(screen.getByText('Nothing changes for your features.')).toBeTruthy();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.getByRole('link', { name: 'Contact us to continue' })).toBeTruthy();
    });

    it.each([
      ['a feature', { losses: [push] }],
      ['player profiles', { playerProfilesEnd: true }],
      ['the league plan itself', { fallback: null }],
    ])('should still ask for it without %s', (_name, over) => {
      show({ ...ending, ...over });
      expect(screen.getByRole('checkbox', { name: /I understand what changes/ })).toBeTruthy();
    });
  });

  describe('dropping player profiles another plan still gives', () => {
    const dropping: Partial<PlanChangeReviewData> = {
      from: { ...monthly, playerProfiles: true },
      to: monthly,
      losses: [],
      playerProfilesFrom: 'Valley League',
      affected: { names: [], total: 0, unaffected: 0 },
    };

    it('should ask for no tick when nothing else changes', () => {
      show(dropping);
      expect(screen.getByText('Nothing changes for your features.')).toBeTruthy();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.getByRole('link', { name: 'Contact us to continue' })).toBeTruthy();
    });

    it.each<[string, Partial<PlanChangeReviewData>]>([
      ['no other plan gives them', { playerProfilesFrom: null }],
      ['a feature is lost', { losses: [push] }],
      ['the plan goes down too', { to: { ...monthly, tier: STARTER } }],
      ['the period changes too', { from: { ...yearly, playerProfiles: true } }],
    ])('should still ask for it when %s', (_name, over) => {
      show({ ...dropping, ...over });
      expect(screen.getByRole('checkbox', { name: /I understand what changes/ })).toBeTruthy();
    });
  });

  it.each<[string, Partial<PlanChangeReviewData>, string]>([
    ['the same payer', { playerProfilesFrom: 'Riverside' }, "Riverside's plan (Pro), with player profiles"],
    ['another payer', { playerProfilesFrom: 'Valley' }, "Riverside's plan (Pro), with player profiles from Valley"],
    ['nobody', { playerProfilesFrom: null }, "Riverside's plan (Pro)"],
  ])("should say the league's plan comes with player profiles when they stay with %s", (_name, over, label) => {
    const from = { ...monthly, playerProfiles: true };
    show({ kind: 'cancel', from, to: { ...monthly, tier: FREE }, fallback: { by: 'Riverside', tier: PRO }, ...over });
    expect(screen.getByText('To').nextElementSibling?.textContent).toBe(label);
  });

  it('should name who else changes, count the rest, and say who does not', () => {
    show();
    const text = section('Who else is affected');
    expect(text).toContain('Minors');
    expect(text).toContain('and 12 more');
    expect(text).toContain("2 teams on other plans don't change.");
  });

  describe("using the league's plan", () => {
    const use = () => screen.getByRole('button', { name: "Use Valley League's plan" });

    it('should apply it and return to the billing page', async () => {
      mockApply.mockResolvedValue(null);
      show(leaguePlan);
      expect(screen.queryByText('Contact us to continue')).toBeNull();
      expect(section('What changes, and when')).toContain("Valley League's plan");
      await act(async () => {
        fireEvent.click(use());
      });
      expect(mockApply).toHaveBeenCalledWith('team-1', 'reviewed-code');
      expect(mockPush).toHaveBeenCalledWith('/billing');
      expect(mockRefresh).toHaveBeenCalled();
    });

    it.each([
      ['a refusal', () => mockApply.mockResolvedValue('Reload the page to see your plan.'), 'Reload the page to see your plan.'],
      ['a failure', () => mockApply.mockRejectedValue(new Error('offline')), 'Something went wrong. Please try again.'],
    ])('should show %s in place and allow another try', async (_name, arrange, message) => {
      const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      arrange();
      show(leaguePlan);
      await act(async () => {
        fireEvent.click(use());
      });
      expect(screen.getByRole('alert').textContent).toBe(message);
      expect(mockPush).not.toHaveBeenCalled();
      expect((use() as HTMLButtonElement).disabled).toBe(false);
      logged.mockRestore();
    });

    it('should wait for the tick when something is lost', () => {
      show({ ...leaguePlan, playersLosing: { timing: 'later', count: 2, graceDays: 30 } });
      expect((use() as HTMLButtonElement).disabled).toBe(true);
      tick();
      expect((use() as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it.each<[string, Partial<PlanChangeReviewData>]>([
    ['a downgrade', {}],
    ["the league's plan", leaguePlan],
    ['an unavailable change', { unavailable: 'Not here.' }],
  ])('should give a platform admin no action on %s', (_name, over) => {
    show({ ...over, readOnly: true });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: /contact/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to billing' })).toBeTruthy();
  });
});
